import { AdspId } from '@abgov/adsp-service-sdk';
import { decodeAfter, encodeNext, InvalidOperationError, Results } from '@core-services/core-common';
import * as HttpStatusCodes from 'http-status-codes';
import { Model, model } from 'mongoose';
import { v4 as uuidv4 } from 'uuid';
import { Logger } from 'winston';
import {
  FormRegistrationCriteria,
  FormRegistrationEntity,
  FormRegistrationRepository,
  normalizeEmail,
  RegistrationStatus,
} from '../form';
import { formRegistrationSchema } from './schema';
import { FormRegistrationDoc } from './types';

// Not locked, or the lock expired, or (for the review that took it) held by the given lock.
const isUnlocked = (lockId?: string) => ({
  $or: [
    { reviewLock: null },
    { 'reviewLock.until': { $lt: new Date() } },
    ...(lockId ? [{ 'reviewLock.id': lockId }] : []),
  ],
});

export class MongoFormRegistrationRepository implements FormRegistrationRepository {
  private registrationModel: Model<Document & FormRegistrationDoc>;

  constructor(private logger: Logger) {
    this.registrationModel = model<Document & FormRegistrationDoc>('formRegistration', formRegistrationSchema);
    this.registrationModel.on('index', (err: unknown) => {
      if (err) {
        this.logger.error(`Error encountered ensuring index: ${err}`);
      }
    });
  }

  async get(tenantId: AdspId, definitionId: string, id: string): Promise<FormRegistrationEntity> {
    const doc = await this.registrationModel
      .findOne({ tenantId: tenantId.toString(), formDefinitionId: definitionId, id }, null, { lean: true })
      .exec();
    return doc ? this.fromDoc(tenantId, doc) : null;
  }

  async getLatestByEmail(tenantId: AdspId, definitionId: string, email: string): Promise<FormRegistrationEntity> {
    const doc = await this.registrationModel
      .findOne({ tenantId: tenantId.toString(), formDefinitionId: definitionId, email: normalizeEmail(email) }, null, {
        lean: true,
      })
      .sort({ submittedAt: -1 })
      .exec();
    return doc ? this.fromDoc(tenantId, doc) : null;
  }

  async find(top: number, after: string, criteria: FormRegistrationCriteria): Promise<Results<FormRegistrationEntity>> {
    if (!criteria?.tenantIdEquals) {
      throw new InvalidOperationError('Cannot retrieve registrations without tenant context.');
    }

    const skip = decodeAfter(after);
    const query: Record<string, unknown> = {
      tenantId: criteria.tenantIdEquals.toString(),
      formDefinitionId: criteria.definitionIdEquals,
    };
    if (criteria.statusEquals) {
      query.status = criteria.statusEquals;
    }

    const [docs, total] = await Promise.all([
      this.registrationModel.find(query, null, { lean: true }).sort({ submittedAt: -1 }).skip(skip).limit(top).exec(),
      this.registrationModel.countDocuments(query).exec(),
    ]);

    return {
      results: docs.map((doc) => this.fromDoc(criteria.tenantIdEquals, doc)),
      page: {
        after,
        next: encodeNext(docs.length, top, skip),
        size: docs.length,
        total,
      },
    };
  }

  async create(entity: FormRegistrationEntity): Promise<FormRegistrationEntity> {
    const pendingExists = await this.registrationModel
      .exists({
        tenantId: entity.tenantId.toString(),
        formDefinitionId: entity.formDefinitionId,
        email: entity.email,
        status: RegistrationStatus.Pending,
      })
      .exec();
    if (pendingExists) {
      throw new InvalidOperationError('A pending registration already exists for this email address and form.', {
        statusCode: HttpStatusCodes.CONFLICT,
      });
    }

    const doc = await this.registrationModel.findOneAndUpdate(
      { tenantId: entity.tenantId.toString(), id: entity.id },
      this.toDoc(entity),
      { upsert: true, returnDocument: 'after', lean: true },
    );
    return this.fromDoc(entity.tenantId, doc);
  }

  async lockForReview(entity: FormRegistrationEntity, until: Date): Promise<string> {
    const lockId = uuidv4();
    const doc = await this.registrationModel
      .findOneAndUpdate(
        {
          tenantId: entity.tenantId.toString(),
          formDefinitionId: entity.formDefinitionId,
          id: entity.id,
          status: RegistrationStatus.Pending,
          ...isUnlocked(),
        },
        { $set: { reviewLock: { id: lockId, until } } },
        { returnDocument: 'after', lean: true },
      )
      .exec();
    return doc ? lockId : null;
  }

  async releaseReviewLock(entity: FormRegistrationEntity, lockId: string): Promise<void> {
    await this.registrationModel
      .updateOne(
        {
          tenantId: entity.tenantId.toString(),
          formDefinitionId: entity.formDefinitionId,
          id: entity.id,
          'reviewLock.id': lockId,
        },
        { $unset: { reviewLock: '' } },
      )
      .exec();
  }

  async updateIfPending(entity: FormRegistrationEntity, lockId?: string): Promise<FormRegistrationEntity> {
    const doc = await this.registrationModel
      .findOneAndUpdate(
        {
          tenantId: entity.tenantId.toString(),
          formDefinitionId: entity.formDefinitionId,
          id: entity.id,
          status: RegistrationStatus.Pending,
          ...isUnlocked(lockId),
        },
        {
          $set: {
            status: entity.status,
            reviewedAt: entity.reviewedAt,
            reviewedBy: entity.reviewedBy,
            reviewComment: entity.reviewComment,
            reviewCommentShared: entity.reviewCommentShared,
          },
          $unset: { reviewLock: '' },
        },
        { returnDocument: 'after', lean: true },
      )
      .exec();
    return doc ? this.fromDoc(entity.tenantId, doc) : null;
  }

  async deleteAll(tenantId: AdspId, definitionId: string): Promise<number> {
    const { deletedCount } = await this.registrationModel
      .deleteMany({ tenantId: tenantId.toString(), formDefinitionId: definitionId })
      .exec();
    return deletedCount;
  }

  private toDoc(entity: FormRegistrationEntity): FormRegistrationDoc {
    return {
      id: entity.id,
      tenantId: entity.tenantId.toString(),
      formDefinitionId: entity.formDefinitionId,
      status: entity.status,
      userId: entity.userId,
      firstName: entity.firstName,
      lastName: entity.lastName,
      email: entity.email,
      data: entity.data,
      submittedAt: entity.submittedAt,
      reviewedAt: entity.reviewedAt,
      reviewedBy: entity.reviewedBy,
      reviewComment: entity.reviewComment,
      reviewCommentShared: entity.reviewCommentShared,
    };
  }

  private fromDoc(tenantId: AdspId, doc: FormRegistrationDoc): FormRegistrationEntity {
    return new FormRegistrationEntity({
      id: doc.id,
      tenantId,
      formDefinitionId: doc.formDefinitionId,
      status: doc.status as RegistrationStatus,
      userId: doc.userId,
      firstName: doc.firstName,
      lastName: doc.lastName,
      email: doc.email,
      data: doc.data || {},
      submittedAt: doc.submittedAt,
      reviewedAt: doc.reviewedAt,
      reviewedBy: doc.reviewedBy ? { id: doc.reviewedBy.id, name: doc.reviewedBy.name } : undefined,
      reviewComment: doc.reviewComment,
      reviewCommentShared: doc.reviewCommentShared,
    });
  }
}

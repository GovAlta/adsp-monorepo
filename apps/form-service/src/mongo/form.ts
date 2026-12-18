import { AdspId } from '@abgov/adsp-service-sdk';
import { decodeAfter, encodeNext, InvalidOperationError, Results } from '@core-services/core-common';
import { Model, model } from 'mongoose';
import { Logger } from 'winston';
import {
  FormCriteria,
  FormEntity,
  FormRepository,
  FormStatus,
  OUTSTANDING_DRAFT_STATUSES,
  OutstandingDraftCount,
  ResultsSort,
} from '../form';
import { FormDefinitionRepository, OutstandingDraftRepository, SubmissionCountRepository } from '../form';
import { NotificationService, Subscriber } from '../notification';
import { toDataCriteriaQuery } from './criteria';
import { toSortError, toSortQuery } from './sort';
import { formSchema } from './schema';
import { FormDoc } from './types';

const SORT_FIELDS = {
  created: 'created',
  status: 'status',
};

export class MongoFormRepository implements FormRepository, OutstandingDraftRepository, SubmissionCountRepository {
  private model: Model<Document & FormDoc>;

  constructor(
    private logger: Logger,
    private definitionRepository: FormDefinitionRepository,
    private notificationService: NotificationService,
  ) {
    this.model = model<Document & FormDoc>('form', formSchema);
    this.model.on('index', (err: unknown) => {
      if (err) {
        this.logger.error(`Error encountered ensuring index: ${err}`);
      }
    });
  }

  find(top: number, after: string, criteria: FormCriteria, sort?: ResultsSort): Promise<Results<FormEntity>> {
    const skip = decodeAfter(after);
    const baseQuery: Record<string, unknown> = {};

    if (criteria?.tenantIdEquals) {
      baseQuery.tenantId = criteria.tenantIdEquals.toString();
    }

    if (criteria?.definitionIdEquals) {
      //check for case insensitivity.
      baseQuery.definitionId = { $regex: `${criteria?.definitionIdEquals}`, $options: 'i' };
    }

    if (criteria?.createdByIdEquals) {
      baseQuery['createdBy.id'] = criteria.createdByIdEquals;
    }

    const query: Record<string, unknown> = { ...baseQuery };

    if (criteria?.statusEquals) {
      query.status = criteria.statusEquals;
    }

    if (criteria?.lockedBefore) {
      query.locked = { $lt: criteria.lockedBefore };
    }

    if (criteria?.lastAccessedBefore) {
      query.lastAccessed = { $lt: criteria.lastAccessedBefore };
    }

    if (criteria?.hashEquals) {
      query.hash = criteria.hashEquals;
    }

    if (criteria?.anonymousApplicantEquals !== undefined) {
      query.anonymousApplicant = criteria.anonymousApplicantEquals;
    }

    if (criteria?.createDateAfter || criteria?.createDateBefore) {
      query.created = {
        ...(criteria.createDateAfter ? { $gte: new Date(criteria.createDateAfter) } : {}),
        ...(criteria.createDateBefore ? { $lte: new Date(criteria.createDateBefore) } : {}),
      };
    }

    if (criteria?.dataCriteria) {
      Object.assign(query, toDataCriteriaQuery(criteria.dataCriteria, 'data'));
    }

    const results = new Promise<FormEntity[]>((resolve, reject) => {
      this.model
        .find(query, null, { lean: true })
        .sort(toSortQuery(sort, SORT_FIELDS, 'data'))
        .skip(skip)
        .limit(top)
        .exec((err, docs) =>
          err ? reject(toSortError(err, sort)) : resolve(Promise.all(docs.map((doc) => this.fromDoc(doc)))),
        );
    });
    const total = this.model.countDocuments(baseQuery).exec();

    return Promise.all([results, total]).then(([docs, total]) => ({
      results: docs,
      page: {
        after,
        next: encodeNext(docs.length, top, skip),
        size: docs.length,
        total,
      },
    }));
  }

  get(tenantId: AdspId, id: string): Promise<FormEntity> {
    return new Promise<FormEntity>((resolve, reject) => {
      this.model.findOne({ tenantId: tenantId.toString(), id }, null, { lean: true }).exec(async (err, doc) => {
        if (err) {
          reject(err);
        } else {
          const entity = doc ? this.fromDoc(doc) : null;
          resolve(entity);
        }
      });
    });
  }

  async save(entity: FormEntity): Promise<FormEntity> {
    try {
      const updateDoc = this.toDoc(entity);
      const { data, files, status, lastAccessed, locked, submitted, hash, ...insertDoc } = updateDoc;
      const doc = await this.model.findOneAndUpdate(
        { tenantId: entity.tenantId.toString(), id: entity.id },
        { $setOnInsert: insertDoc, $set: { data, files, status, lastAccessed, locked, submitted, hash } },
        { upsert: true, new: true, lean: true },
      );

      return this.fromDoc(doc);
    } catch (err) {
      if (err?.code == 11000) {
        throw new InvalidOperationError('Cannot create duplicate form.');
      } else {
        throw err;
      }
    }
  }

  delete(entity: FormEntity): Promise<boolean> {
    return new Promise<boolean>((resolve, reject) => {
      this.model
        .findOneAndDelete({ tenantId: entity.tenantId.toString(), id: entity.id })
        .exec((err, doc) => (err ? reject(err) : resolve(!!doc)));
    });
  }

  async countOutstandingDrafts(inactiveBefore: Date): Promise<OutstandingDraftCount[]> {
    const rows = await this.model
      .aggregate<{ _id: Omit<OutstandingDraftCount, 'count'>; count: number }>([
        { $match: { status: { $in: OUTSTANDING_DRAFT_STATUSES }, dryRun: { $ne: true } } },
        {
          $group: {
            _id: {
              tenantId: '$tenantId',
              // Older records may not have the flag; the schema default treats them as not anonymous.
              anonymousApplicant: { $eq: ['$anonymousApplicant', true] },
              state: {
                $cond: [
                  { $eq: ['$status', FormStatus.Locked] },
                  'locked',
                  { $cond: [{ $lt: ['$lastAccessed', inactiveBefore] }, 'inactive_90d', 'active'] },
                ],
              },
            },
            count: { $sum: 1 },
          },
        },
      ])
      .exec();

    return rows.map(({ _id, count }) => ({ ..._id, count }));
  }

  async countSubmittedByDefinition(tenantId: AdspId, definitionIds: string[]): Promise<Record<string, number>> {
    const rows = await this.model
      .aggregate<{ _id: string; count: number }>([
        {
          $match: {
            tenantId: tenantId.toString(),
            definitionId: { $in: definitionIds },
            status: FormStatus.Submitted,
            dryRun: { $ne: true },
          },
        },
        { $group: { _id: '$definitionId', count: { $sum: 1 } } },
      ])
      .exec();

    return Object.fromEntries(rows.map(({ _id, count }) => [_id, count]));
  }

  private toDoc(entity: FormEntity): FormDoc {
    return {
      tenantId: entity.tenantId.toString(),
      id: entity.id,
      formDraftUrl: entity.formDraftUrl,
      anonymousApplicant: entity.anonymousApplicant,
      definitionId: entity.definition?.id,
      // NOTE: This is only set on insert (create).
      // The UUID is necessary due to backwards compatibility with a unique index on tenant, definition, and applicant IDs.
      // Setting form ID makes the unique context effectively tenant, definition, form IDs.
      // Setting the applicant URN restricts to one per applicant.
      applicantId:
        entity.definition?.oneFormPerApplicant && entity.applicant
          ? entity.applicant.urn.toString() // Creating user ID might be better, but that can be an intake service account.
          : entity.id,
      subscriberId: entity.applicant?.urn.toString(),
      status: entity.status,
      created: entity.created,
      createdBy: entity.createdBy,
      locked: entity.locked,
      submitted: entity.submitted,
      lastAccessed: entity.lastAccessed,
      securityClassification: entity.securityClassification,
      hash: entity.hash,
      data: entity.data,
      files: Object.entries(entity.files).reduce(
        (fs, [key, f]) => ({ ...fs, [key.replaceAll('.', ':')]: f?.toString() }),
        {},
      ),
      dryRun: entity.dryRun,
      registeredId: entity.registeredId,
    };
  }

  private fromDoc = async (doc: FormDoc): Promise<FormEntity> => {
    const tenantId = AdspId.parse(doc.tenantId);
    const definition = await this.definitionRepository.getDefinition(tenantId, doc.definitionId);

    let applicant: Subscriber;
    if (AdspId.isAdspId(doc.subscriberId)) {
      applicant = await this.notificationService.getSubscriber(tenantId, AdspId.parse(doc.subscriberId));
    } else if (AdspId.isAdspId(doc.applicantId)) {
      // NOTE: The applicant ID is a UUID in case there's no associated Subscriber;
      // this is necessary for backwards compatibility with index.
      applicant = await this.notificationService.getSubscriber(tenantId, AdspId.parse(doc.applicantId));
    }

    return new FormEntity(
      this,
      tenantId,
      definition,
      applicant,
      {
        id: doc.id,
        formDraftUrl: doc.formDraftUrl,
        anonymousApplicant: doc.anonymousApplicant,
        status: doc.status,
        created: doc.created,
        createdBy: doc.createdBy,
        locked: doc.locked,
        submitted: doc.submitted,
        lastAccessed: doc.lastAccessed,
        data: doc.data,
        securityClassification: doc.securityClassification,
        files: Object.entries(doc.files).reduce(
          (fs, [key, f]) => ({ ...fs, [key.replaceAll(':', '.')]: f ? AdspId.parse(f) : null }),
          {},
        ),
        dryRun: doc.dryRun,
      },
      doc.hash,
    );
  };
}

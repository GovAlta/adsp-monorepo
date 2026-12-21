import { Document, Model, model } from 'mongoose';
import { Logger } from 'winston';
import { TenantDeletionRecord, TenantDeletionStatus } from '../tenant/models/deletionRecord';
import { TenantDeletionRepository } from '../tenant/repository/deletionRecord';
import { tenantDeletionRecordSchema } from './schema/deletionRecord';

export class MongoTenantDeletionRepository implements TenantDeletionRepository {
  private recordModel: Model<TenantDeletionRecord & Document>;

  constructor(private logger: Logger) {
    this.recordModel = model<TenantDeletionRecord & Document>('tenantDeletionRecord', tenantDeletionRecordSchema);
    this.recordModel.on('index', (err: unknown) => {
      if (err) {
        this.logger.error(`Error encountered ensuring index: ${err}`);
      }
    });
  }

  async save(record: TenantDeletionRecord): Promise<TenantDeletionRecord> {
    const doc = await this.recordModel.findOneAndUpdate({ tenantId: `${record.tenantId}` }, record, {
      upsert: true,
      new: true,
      lean: true,
    });
    return this.fromDoc(doc);
  }

  async get(tenantId: string): Promise<TenantDeletionRecord | null> {
    const doc = await this.recordModel.findOne({ tenantId: `${tenantId}` }).lean();
    return doc ? this.fromDoc(doc) : null;
  }

  async find({ statusEquals }: { statusEquals?: TenantDeletionStatus } = {}): Promise<TenantDeletionRecord[]> {
    const query = statusEquals ? { status: `${statusEquals}` } : {};
    const docs = await this.recordModel.find(query).sort({ deletedAt: -1 }).lean();
    return docs.map((doc) => this.fromDoc(doc));
  }

  async delete(tenantId: string): Promise<boolean> {
    const { deletedCount } = await this.recordModel.deleteOne({ tenantId: `${tenantId}` });
    return deletedCount > 0;
  }

  private fromDoc(doc: TenantDeletionRecord): TenantDeletionRecord {
    return {
      tenantId: doc.tenantId,
      tenantName: doc.tenantName,
      status: doc.status,
      deletedAt: doc.deletedAt,
      deletedBy: { id: doc.deletedBy.id, name: doc.deletedBy.name },
      ...(doc.purgedAt ? { purgedAt: doc.purgedAt } : {}),
      ...(doc.purgedBy ? { purgedBy: { id: doc.purgedBy.id, name: doc.purgedBy.name } } : {}),
      ...(doc.purgeMethod ? { purgeMethod: doc.purgeMethod } : {}),
    };
  }
}

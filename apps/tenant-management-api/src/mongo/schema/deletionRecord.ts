import { Schema } from 'mongoose';

const actorSchema = new Schema({ id: { type: String, required: true }, name: { type: String } }, { _id: false });

export const tenantDeletionRecordSchema: Schema = new Schema(
  {
    tenantId: { type: String, required: true, unique: true },
    tenantName: { type: String, required: true },
    status: { type: String, enum: ['soft-deleted', 'purged'], required: true },
    deletedAt: { type: Date, required: true },
    deletedBy: { type: actorSchema, required: true },
    purgedAt: { type: Date },
    purgedBy: { type: actorSchema },
    purgeMethod: { type: String, enum: ['api', 'automated'] },
  },
  { timestamps: true },
);

tenantDeletionRecordSchema.index({ status: 1, deletedAt: -1 });

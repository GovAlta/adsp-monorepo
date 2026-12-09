import { Schema, SchemaTypes } from 'mongoose';

export const revisionSchema = new Schema({
  namespace: {
    type: String,
    required: true,
  },
  name: {
    type: String,
    required: true,
  },
  tenant: String,
  revision: {
    type: Number,
    required: true,
    index: true,
  },
  created: {
    type: Date,
    required: false,
  },
  lastUpdated: {
    type: Date,
    required: false,
  },
  configuration: {
    type: SchemaTypes.Mixed,
    required: true,
  },
},
  // An empty configuration must be stored as {}, as the update path stores it.
  { minimize: false },
);
// Descending revision gives this unique index a key pattern different from the old non-unique index, so the two can
// exist together while the old one is dropped.
revisionSchema.index({ namespace: 1, name: 1, tenant: 1, revision: -1 }, { unique: true });

export const activeRevisionSchema = new Schema({
  namespace: {
    type: String,
    required: true,
  },
  name: {
    type: String,
    required: true,
  },
  tenant: String,
  active: {
    type: Number,
    required: false,
  },
  created: {
    type: Date,
    required: false,
  },
  lastUpdated: {
    type: Date,
    required: false,
  },
});

activeRevisionSchema.index({ namespace: 1, name: 1, tenant: 1 });

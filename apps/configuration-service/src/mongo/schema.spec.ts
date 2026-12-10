import { model } from 'mongoose';
import { revisionSchema } from './schema';

const indexes = () => revisionSchema.indexes() as unknown as [Record<string, number>, { unique?: boolean }][];

describe('revisionSchema', () => {
  it('keeps the non-unique index on namespace, name, tenant and revision', () => {
    expect(indexes().map(([fields]) => fields)).toContainEqual({
      namespace: 1,
      name: 1,
      tenant: 1,
      revision: 1,
    });
  });

  it('declares no unique index, because Cosmos DB cannot add one to a collection that has documents', () => {
    expect(indexes().filter(([, options]) => options?.unique)).toEqual([]);
  });

  it('keeps an empty configuration when a revision is saved', () => {
    const Revision = model('schema-spec-revision', revisionSchema);
    const doc = new Revision({ namespace: 'app', name: 'settings', revision: 0, configuration: {} });

    expect((doc as unknown as { toBSON(): { configuration: unknown } }).toBSON().configuration).toEqual({});
    expect(doc.toObject().configuration).toEqual({});
  });
});

import { model } from 'mongoose';
import { revisionSchema } from './schema';

describe('revisionSchema', () => {
  it('has a unique index on namespace, name, tenant and descending revision', () => {
    expect(revisionSchema.indexes()).toContainEqual([
      { namespace: 1, name: 1, tenant: 1, revision: -1 },
      expect.objectContaining({ unique: true }),
    ]);
  });

  it('keeps an empty configuration when a revision is saved', () => {
    const Revision = model('schema-spec-revision', revisionSchema);
    const doc = new Revision({ namespace: 'app', name: 'settings', revision: 0, configuration: {} });

    expect((doc as unknown as { toBSON(): { configuration: unknown } }).toBSON().configuration).toEqual({});
    expect(doc.toObject().configuration).toEqual({});
  });
});

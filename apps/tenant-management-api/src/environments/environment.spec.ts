describe('environment', () => {
  const original = process.env.TENANT_CREATION_LIMIT_PER_USER;

  afterEach(() => {
    if (original === undefined) {
      delete process.env.TENANT_CREATION_LIMIT_PER_USER;
    } else {
      process.env.TENANT_CREATION_LIMIT_PER_USER = original;
    }
    jest.restoreAllMocks();
  });

  function load(limit: string | undefined) {
    if (limit === undefined) {
      delete process.env.TENANT_CREATION_LIMIT_PER_USER;
    } else {
      process.env.TENANT_CREATION_LIMIT_PER_USER = limit;
    }
    let loaded: typeof import('./environment').environment;
    jest.isolateModules(() => {
      loaded = require('./environment').environment;
    });
    return loaded;
  }

  describe('TENANT_CREATION_LIMIT_PER_USER', () => {
    it('defaults to three tenants per user', () => {
      expect(load(undefined).TENANT_CREATION_LIMIT_PER_USER).toBe(3);
    });

    it.each([
      ['2', 2],
      ['0', 0],
    ])('reads %p from the environment', (value, expected) => {
      expect(load(value).TENANT_CREATION_LIMIT_PER_USER).toBe(expected);
    });

    it.each(['-1', '1.5', 'two'])('reports %p as invalid', (value) => {
      const reported = jest.spyOn(console, 'error').mockImplementation(() => undefined);

      load(value);

      expect(reported).toHaveBeenCalledWith(expect.stringContaining('TENANT_CREATION_LIMIT_PER_USER'));
    });
  });
});

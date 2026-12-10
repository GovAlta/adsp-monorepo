import { AjvValidationService } from '@core-services/core-common';
import type { Logger } from 'winston';
import { emptyCatalogue, permissionCatalogueSchema } from '.';
import { formCatalogue } from './testing';

describe('permissionCatalogueSchema', () => {
  const logger = { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() } as unknown as Logger;
  const service = new AjvValidationService(logger);
  service.setSchema('platform:permission-catalogue', permissionCatalogueSchema);
  const validate = (value: unknown) => () => service.validate('catalogue', 'platform:permission-catalogue', value);

  it('accepts the Form catalogue with a lastChange', () => {
    const catalogue = {
      ...formCatalogue(),
      lastChange: { userId: 'u-1', userName: 'Jane Admin', at: '2026-12-10T16:20:00.000Z' },
    };

    expect(validate(catalogue)).not.toThrow();
  });

  it('accepts the empty catalogue', () => {
    expect(validate(emptyCatalogue())).not.toThrow();
  });

  it('rejects a permission with no endpoints', () => {
    const catalogue = formCatalogue();
    catalogue.permissions[0].endpoints = [];

    expect(validate(catalogue)).toThrow();
  });

  it('rejects a property that the shape does not have', () => {
    const catalogue = formCatalogue();
    (catalogue.permissions[0] as unknown as Record<string, unknown>).roles = ['reader'];

    expect(validate(catalogue)).toThrow();
  });

  it('rejects a method that is not allowed', () => {
    const catalogue = formCatalogue();
    catalogue.permissions[0].endpoints[0].method = 'HEAD' as never;

    expect(validate(catalogue)).toThrow();
  });
});

describe('emptyCatalogue', () => {
  it('has no groups and no permissions', () => {
    expect(emptyCatalogue()).toEqual({ groups: [], permissions: [] });
  });

  it('gives a new object each time', () => {
    expect(emptyCatalogue()).not.toBe(emptyCatalogue());
  });
});

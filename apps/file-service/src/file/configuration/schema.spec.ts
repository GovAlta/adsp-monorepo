import { AjvValidationService } from '@core-services/core-common';
import { Logger } from 'winston';
import { configurationSchema } from './schema';

describe('configuration', () => {
  const logger = {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  };

  it('is valid json schema', () => {
    const service = new AjvValidationService(logger as unknown as Logger);
    service.setSchema('configuration', { $ref: 'http://json-schema.org/draft-07/schema#' });
    service.validate('test', 'configuration', configurationSchema);
  });

  it('accepts maxFileSize up to 1 GB and rejects larger values', () => {
    const service = new AjvValidationService(logger as unknown as Logger);
    service.setSchema('file-types', configurationSchema);
    const type = (maxFileSize: number) => ({
      test: { id: 'test', name: 'Test', anonymousRead: false, readRoles: [], updateRoles: [], maxFileSize },
    });

    expect(() => service.validate('test', 'file-types', type(1024 * 1024 * 1024))).not.toThrow();
    expect(() => service.validate('test', 'file-types', type(1024 * 1024 * 1024 + 1))).toThrow();
    expect(() => service.validate('test', 'file-types', type(0))).toThrow();
    expect(() => service.validate('test', 'file-types', type(null))).not.toThrow();
  });
});

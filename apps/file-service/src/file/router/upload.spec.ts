import { adspId } from '@abgov/adsp-service-sdk';
import { InvalidOperationError, NotFoundError } from '@core-services/core-common';
import { NextFunction, Request, Response } from 'express';
import * as multer from 'multer';
import { Logger } from 'winston';
import { FileEntity, FileTypeEntity } from '../model';
import { FileType } from '../types';
import { FileStorageEngine, uploadSingleFile } from './upload';

jest.mock('../../utils/fileTypeDetector', () => ({
  FileTypeDetector: jest.fn().mockImplementation(() => ({
    detect: jest.fn().mockResolvedValue({
      fileType: { mime: 'image/jpeg' },
      fileStream: {},
    }),
  })),
}));

describe('upload', () => {
  const tenantId = adspId`urn:ads:platform:tenant-service:v2:/tenants/test`;
  const loggerMock = {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
  } as unknown as Logger;

  const storageProviderMock = {
    readFile: jest.fn(),
    saveFile: jest.fn(),
    copyFile: jest.fn(),
    deleteFile: jest.fn(),
  };

  const fileRepositoryMock = {
    find: jest.fn(),
    get: jest.fn(),
    save: jest.fn(),
    delete: jest.fn(),
  };

  const fileType: FileType = {
    tenantId,
    id: 'test',
    name: 'Test',
    anonymousRead: false,
    readRoles: ['test-reader'],
    updateRoles: ['test-updater'],
  };

  const file = new FileEntity(storageProviderMock, fileRepositoryMock, new FileTypeEntity(fileType), {
    tenantId,
    id: 'test',
    filename: 'test.txt',
    recordId: 'test-123',
    securityClassification: 'Public',
    deleted: false,
    scanned: true,
    size: 123,
    mimeType: 'application/pdf',
    created: new Date(),
    createdBy: { id: 'tester', name: 'Tester' },
  });

  it('can be created', () => {
    const engine = new FileStorageEngine(loggerMock, fileRepositoryMock, storageProviderMock);
    expect(engine).toBeTruthy();
  });

  describe('handleFile', () => {
    const engine = new FileStorageEngine(loggerMock, fileRepositoryMock, storageProviderMock);
    it('can handle file.', async () => {
      const req = {
        getConfiguration: jest.fn(),
        user: {
          tenantId,
          id: 'test',
          roles: ['test-updater'],
        },
        query: {},
        body: { type: 'test' },
      };
      const multerFile = { stream: {} };
      const cb = jest.fn();

      const configuration = { test: new FileTypeEntity(fileType) };
      req.getConfiguration.mockResolvedValueOnce(configuration);
      storageProviderMock.saveFile.mockResolvedValueOnce(true);
      fileRepositoryMock.save.mockResolvedValueOnce(file);

      await engine._handleFile(req as unknown as Request, multerFile as Express.Multer.File, cb);
      expect(req['fileEntity']).toBe(file);
      expect(req['uploadFileTypeId']).toBe('test');
      expect(cb).toHaveBeenCalled();
    });

    it('can call cb with not found.', async () => {
      const req = {
        getConfiguration: jest.fn(),
        user: {
          tenantId,
          id: 'test',
          roles: ['test-updater'],
        },
        query: {},
        body: { type: 'test' },
      };
      const multerFile = {};
      const cb = jest.fn();

      const configuration = {};
      req.getConfiguration.mockResolvedValueOnce(configuration);

      await engine._handleFile(req as unknown as Request, multerFile as Express.Multer.File, cb);
      expect(cb).toHaveBeenCalledWith(expect.any(NotFoundError));
    });

    it('can call cb with invalid for no type.', async () => {
      const req = {
        getConfiguration: jest.fn(),
        user: {
          tenantId,
          id: 'test',
          roles: ['test-updater'],
        },
        query: {},
        body: {},
      };
      const multerFile = {};
      const cb = jest.fn();

      await engine._handleFile(req as unknown as Request, multerFile as Express.Multer.File, cb);
      expect(cb).toHaveBeenCalledWith(expect.any(InvalidOperationError));
    });

    it('can call cb with invalid for invalid filename.', async () => {
      const req = {
        getConfiguration: jest.fn(),
        user: {
          tenantId,
          id: 'test',
          roles: ['test-updater'],
        },
        query: {},
        body: { type: 'test', filename: '/343/.exe' },
      };
      const multerFile = {};
      const cb = jest.fn();

      await engine._handleFile(req as unknown as Request, multerFile as Express.Multer.File, cb);
      expect(cb).toHaveBeenCalledWith(expect.any(InvalidOperationError));
    });
  });

  describe('uploadSingleFile', () => {
    const metricsMock = {
      recordUpload: jest.fn(),
      recordUploadFailure: jest.fn(),
      recordDownload: jest.fn(),
      recordDeletion: jest.fn(),
    };
    const failingUpload = (err: unknown) =>
      ({
        single: jest.fn(() => (_req: Request, _res: Response, callback: NextFunction) => callback(err)),
      }) as unknown as multer.Multer;

    beforeEach(() => {
      metricsMock.recordUploadFailure.mockReset();
    });

    it('maps file size errors to 413', () => {
      const upload = {
        single: jest.fn(() => (_req: Request, _res: Response, callback: NextFunction) =>
          callback(new multer.MulterError('LIMIT_FILE_SIZE')),
        ),
      } as unknown as multer.Multer;
      const next = jest.fn();

      uploadSingleFile(upload)({} as Request, {} as Response, next);

      expect(next).toHaveBeenCalledWith(
        expect.objectContaining({ extra: expect.objectContaining({ statusCode: 413 }) }),
      );
    });

    it('counts a rejected upload with the resolved file type', () => {
      const req = { tenant: { id: tenantId }, uploadFileTypeId: 'test' };
      const next = jest.fn();

      uploadSingleFile(failingUpload(new multer.MulterError('LIMIT_FILE_SIZE')), metricsMock)(
        req as unknown as Request,
        {} as Response,
        next,
      );

      expect(metricsMock.recordUploadFailure).toHaveBeenCalledWith(
        tenantId,
        'test',
        expect.objectContaining({ extra: expect.objectContaining({ statusCode: 413 }) }),
      );
    });

    it('counts a storage failure with the error passed on', () => {
      const req = { tenant: { id: tenantId } };
      const next = jest.fn();
      const err = new Error('Storage provider failed to save uploaded file.');

      uploadSingleFile(failingUpload(err), metricsMock)(req as unknown as Request, {} as Response, next);

      expect(metricsMock.recordUploadFailure).toHaveBeenCalledWith(tenantId, undefined, err);
      expect(next).toHaveBeenCalledWith(err);
    });

    it('does not count a successful upload as a failure', () => {
      const next = jest.fn();

      uploadSingleFile(failingUpload(undefined), metricsMock)({} as Request, {} as Response, next);

      expect(metricsMock.recordUploadFailure).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledWith();
    });
  });

  describe('removeFile', () => {
    const engine = new FileStorageEngine(loggerMock, fileRepositoryMock, storageProviderMock);
    it('can remove file', async () => {
      const req = {
        fileEntity: file,
      };
      const multerFile = {};
      const cb = jest.fn();

      storageProviderMock.deleteFile.mockResolvedValueOnce(true);
      fileRepositoryMock.delete.mockResolvedValueOnce(true);
      await engine._removeFile(req as unknown as Request, multerFile as Express.Multer.File, cb);
      expect(cb).toHaveBeenCalledWith(null);
    });
  });
});

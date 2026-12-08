import { adspId, UnauthorizedUserError } from '@abgov/adsp-service-sdk';
import { InvalidOperationError, NotFoundError, UnauthorizedError } from '@core-services/core-common';
import { Request, Response } from 'express';
import { Logger } from 'winston';
import { Mock, It } from 'moq.ts';
import { downloadFile, getFiles, uploadFile } from '.';
import { FileEntity, FileTypeEntity } from '..';
import { FileRecord, FileType, ServiceUserRoles } from '../types';
import { FileMetrics } from '../metrics';
import { createFileRouter, deleteFile, deleteFiles, fileOperation, getFile, getType, getTypes } from './file';
import { Readable, Writable } from 'stream';

jest.mock('file-type', () => ({ fileTypeFromBuffer: jest.fn() }));

describe('file router', () => {
  const serviceId = adspId`urn:ads:platform:file-service`;
  const apiId = adspId`${serviceId}:v1`;
  const tenantId = adspId`urn:ads:platform:tenant-service:v2:/tenants/test`;
  const loggerMock = {
    debug: jest.fn(),
    info: jest.fn(),
    error: jest.fn(),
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

  const eventServiceMock = {
    send: jest.fn(),
  };

  const auditServiceMock = {
    record: jest.fn(),
    query: jest.fn(),
    flush: jest.fn(),
    droppedEventCount: 0,
  };

  const publicFileType: FileType & { typeId: string } = {
    tenantId,
    id: 'generated-pdf',
    name: 'Test',
    anonymousRead: true,
    readRoles: ['test-reader'],
    updateRoles: ['test-updater'],
    typeId: 'generated-pdf',
  };
  const fileType: FileType & { typeId: string } = {
    tenantId,
    id: 'generated-pdf',
    name: 'Test',
    anonymousRead: false,
    readRoles: ['test-reader'],
    updateRoles: ['test-updater'],
    typeId: 'generated-pdf',
    securityClassification: 'protected a',
  };

  const file = new FileEntity(storageProviderMock, fileRepositoryMock, new FileTypeEntity(fileType), {
    tenantId,
    id: 'test',
    filename: 'test.txt',
    recordId: 'test-123',
    deleted: false,
    scanned: true,
    size: 123,
    created: new Date(),
    createdBy: { id: 'tester', name: 'Tester' },
    securityClassification: 'protected a',
  });

  const publicFile = new FileEntity(storageProviderMock, fileRepositoryMock, new FileTypeEntity(publicFileType), {
    tenantId,
    id: 'test',
    filename: 'test.txt',
    recordId: 'test-123',
    deleted: false,
    scanned: true,
    size: 123,
    created: new Date(),
    createdBy: { id: 'tester', name: 'Tester' },
    securityClassification: 'protected a',
  });

  const fileWithoutTenant = new FileEntity(storageProviderMock, fileRepositoryMock, new FileTypeEntity(fileType), {
    tenantId: null,
    id: 'test',
    filename: 'test.txt',
    recordId: 'test-123',
    deleted: false,
    scanned: true,
    size: 123,
    created: new Date(),
    createdBy: { id: 'tester', name: 'Tester' },
    securityClassification: 'protected a',
  });

  const fileVideo = new FileEntity(storageProviderMock, fileRepositoryMock, new FileTypeEntity(fileType), {
    tenantId,
    id: 'test',
    filename: 'test.txt',
    recordId: 'test-123',
    deleted: false,
    scanned: true,
    size: 123,
    created: new Date(),
    createdBy: { id: 'tester', name: 'Tester' },
    securityClassification: 'protected a',
    mimeType: 'video/mp4',
  });
  const fileImage = new FileEntity(storageProviderMock, fileRepositoryMock, new FileTypeEntity(fileType), {
    tenantId,
    id: 'test',
    filename: 'test.txt',
    recordId: 'test-123',
    deleted: false,
    scanned: true,
    size: 123,
    created: new Date(),
    createdBy: { id: 'tester', name: 'Tester' },
    securityClassification: 'protected a',
    mimeType: 'image/svg+xml',
  });
  const fileWithoutSecurityClassification = new FileEntity(
    storageProviderMock,
    fileRepositoryMock,
    new FileTypeEntity(fileType),
    {
      tenantId,
      id: 'test',
      filename: 'test.txt',
      recordId: 'test-123',
      deleted: false,
      scanned: true,
      size: 123,
      created: new Date(),
      createdBy: { id: 'tester', name: 'Tester' },
    },
  );
  const fileWithoutSecurityClassificationOrType = new FileEntity(storageProviderMock, fileRepositoryMock, null, {
    tenantId,
    id: 'test',
    filename: 'test.txt',
    recordId: 'test-123',
    deleted: false,
    scanned: true,
    size: 123,
    created: new Date(),
    createdBy: { id: 'tester', name: 'Tester' },
  });

  beforeEach(() => {
    storageProviderMock.readFile.mockReset();
    storageProviderMock.saveFile.mockReset();
    storageProviderMock.deleteFile.mockReset();

    fileRepositoryMock.find.mockReset();
    fileRepositoryMock.get.mockReset();
    fileRepositoryMock.save.mockReset();
    storageProviderMock.copyFile.mockReset();
    fileRepositoryMock.delete.mockReset();

    eventServiceMock.send.mockReset();
    auditServiceMock.record.mockReset();
  });

  it('can create router', () => {
    const router = createFileRouter({
      apiId,
      logger: loggerMock,
      storageProvider: storageProviderMock,
      fileRepository: fileRepositoryMock,
      eventService: eventServiceMock,
      auditService: auditServiceMock,
    });
    expect(router).toBeTruthy();
  });

  describe('getTypes', () => {
    it('can get types', async () => {
      const req = {
        user: { tenantId, id: 'test', roles: ['test-reader'] },
        getConfiguration: jest.fn(),
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();

      const configuration = { test: new FileTypeEntity(fileType) };
      req.getConfiguration.mockResolvedValueOnce(configuration);
      await getTypes(req as unknown as Request, res as unknown as Response, next);
      expect(res.send).toHaveBeenCalledWith(
        expect.arrayContaining([expect.objectContaining({ id: 'generated-pdf', name: 'Test' })]),
      );
    });
  });

  describe('getType', () => {
    it('can create handler', () => {
      const handler = getType(loggerMock);
      expect(handler).toBeTruthy();
    });

    it('can get type', async () => {
      const req = {
        user: { tenantId, id: 'test', roles: ['test-reader'] },
        getConfiguration: jest.fn(),
        params: { fileTypeId: 'test' },
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();

      const configuration = { test: new FileTypeEntity(fileType) };
      req.getConfiguration.mockResolvedValueOnce(configuration);

      const handler = getType(loggerMock);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(res.send).toHaveBeenCalledWith(expect.objectContaining({ id: 'generated-pdf', name: 'Test' }));
    });
    it('can not get type because of access problems', async () => {
      const req = {
        user: { tenantId, id: 'test', roles: ['test-reader'] },
        getConfiguration: jest.fn(),
        params: { fileTypeId: 'test' },
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();

      const fileTypeEntityMock = new Mock<FileTypeEntity>(fileType);
      fileTypeEntityMock.setup((m) => m.canAccess(It.IsAny())).returns(false);
      const configuration = { test: fileTypeEntityMock.object() };

      // const configuration = { test: new FileTypeEntity(fileType) };
      req.getConfiguration.mockResolvedValueOnce(configuration);

      const handler = getType(loggerMock);
      await handler(req as unknown as Request, res as unknown as Response, next);

      expect(next).toHaveBeenCalledWith(
        new UnauthorizedError('User (ID: test) not permitted to Access file type.'),
      );
    });

    // it('can get type with empty file type', async () => {
    //   const req = {
    //     user: { tenantId, id: 'test', roles: ['test-reader'] },
    //     getConfiguration: jest.fn(),
    //     params: { fileTypeId: 'test' },
    //   };
    //   const res = {
    //     send: jest.fn(),
    //   };
    //   const next = jest.fn();

    //   const configuration = { test: new FileTypeEntity(null) };
    //   req.getConfiguration.mockResolvedValueOnce(configuration);

    //   const handler = getType(loggerMock);
    //   await handler(req as unknown as Request, res as unknown as Response, next);
    //   expect(res.send).toHaveBeenCalledWith(expect.objectContaining({ id: 'generated-pdf', name: 'Test' }));
    // });

    it('can call next with not found', async () => {
      const req = {
        getConfiguration: jest.fn(),
        params: { fileTypeId: 'test' },
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();

      const configuration = {};
      req.getConfiguration.mockResolvedValueOnce(configuration);

      const handler = getType(loggerMock);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(res.send).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledWith(expect.any(NotFoundError));
    });
  });
  describe('getFiles', () => {
    it('can create handler', () => {
      const handler = getFiles(apiId, fileRepositoryMock);
      expect(handler).toBeTruthy();
    });

    it('can get files', async () => {
      const req = {
        user: {
          tenantId,
          id: 'test',
          roles: [ServiceUserRoles.Admin],
        },
        tenant: {
          id: tenantId,
        },
        getConfiguration: jest.fn(),
        query: { top: '43', criteria: JSON.stringify({ lastAccessedBefore: new Date().toString() }) },
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();

      const page = {};
      fileRepositoryMock.find.mockResolvedValueOnce({ results: [file], page });

      const handler = getFiles(apiId, fileRepositoryMock);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(res.send).toHaveBeenCalledWith(expect.objectContaining({ page }));
    });
    // it('can get files with certain criteria', async () => {
    //   const req = {
    //     user: {
    //       tenantId,
    //       id: 'test',
    //       roles: [ServiceUserRoles.Admin],
    //     },
    //     tenant: {
    //       id: tenantId,
    //     },
    //     getConfiguration: jest.fn(),
    //     query: { top: '43', criteria: JSON.stringify({ lastAccessedBefore: new Date().toString() }) },
    //   };
    //   const res = {
    //     send: jest.fn(),
    //   };
    //   const next = jest.fn();

    //   const page = {};
    //   fileRepositoryMock.find.mockResolvedValueOnce({ results: [file], page });

    //   const handler = getFiles(apiId, fileRepositoryMock);
    //   await handler(req as unknown as Request, res as unknown as Response, next);
    //   expect(res.send).toHaveBeenCalledWith(expect.objectContaining({ page }));
    // });
    it('can get files without security classification', async () => {
      const req = {
        user: {
          tenantId,
          id: 'test',
          roles: [ServiceUserRoles.Admin],
        },
        tenant: {
          id: tenantId,
        },
        getConfiguration: jest.fn(),
        query: {},
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();

      const page = {};
      fileRepositoryMock.find.mockResolvedValueOnce({ results: [fileWithoutSecurityClassification], page });

      const handler = getFiles(apiId, fileRepositoryMock);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(res.send).toHaveBeenCalledWith(expect.objectContaining({ page }));
    });
    it('can get files without security classification or type', async () => {
      const req = {
        user: {
          tenantId,
          id: 'test',
          roles: [ServiceUserRoles.Admin],
        },
        tenant: {
          id: tenantId,
        },
        getConfiguration: jest.fn(),
        query: {},
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();

      const page = {};
      fileRepositoryMock.find.mockResolvedValueOnce({ results: [fileWithoutSecurityClassificationOrType], page });

      const handler = getFiles(apiId, fileRepositoryMock);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(res.send).toHaveBeenCalledWith(expect.objectContaining({ page }));
    });

    it('can throw for no tenant', async () => {
      const req = {
        user: {
          tenantId,
          id: 'test',
          roles: [ServiceUserRoles.Admin],
        },
        getConfiguration: jest.fn(),
        query: {},
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();

      const handler = getFiles(apiId, fileRepositoryMock);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(next).toBeCalledWith(expect.any(InvalidOperationError));
      expect(res.send).not.toBeCalled();
    });
  });

  describe('uploadFile', () => {
    it('can create handler', () => {
      const handler = uploadFile(apiId, loggerMock, eventServiceMock, auditServiceMock);
      expect(handler).toBeTruthy();
    });

    it('can return uploaded file information', () => {
      const req = {
        user: {
          tenantId,
          id: 'test',
          roles: [ServiceUserRoles.Admin],
        },
        fileEntity: file,
        fileTypeEntity: new FileTypeEntity(fileType),
      };
      const res = { send: jest.fn() };
      const next = jest.fn();

      const handler = uploadFile(apiId, loggerMock, eventServiceMock, auditServiceMock);
      handler(req as unknown as Request, res as unknown as Response, next);
      expect(res.send).toHaveBeenCalledWith(expect.objectContaining({ id: file.id, filename: file.filename }));
    });

    it('can call next with invalid for no file.', () => {
      const req = {
        user: {
          tenantId,
          id: 'test',
          roles: [ServiceUserRoles.Admin],
        },
      };
      const res = { send: jest.fn() };
      const next = jest.fn();

      const handler = uploadFile(apiId, loggerMock, eventServiceMock, auditServiceMock);
      handler(req as unknown as Request, res as unknown as Response, next);
      expect(next).toHaveBeenCalledWith(expect.any(InvalidOperationError));
    });
  });

  describe('getFile', () => {
    it('can create handler', () => {
      const handler = getFile(fileRepositoryMock);
      expect(handler).toBeTruthy();
    });

    it('can get file', async () => {
      const req = {
        user: {
          tenantId,
          id: 'test',
          roles: ['test-reader'],
        },
        getConfiguration: jest.fn(),
        params: { fileId: 'test' },
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();

      fileRepositoryMock.get.mockResolvedValueOnce(file);

      const handler = getFile(fileRepositoryMock);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(res.send).not.toHaveBeenCalled();
      expect(req['fileEntity']).toMatchObject({ id: file.id, filename: file.filename });
    });

    it('can call next with not found.', async () => {
      const req = {
        user: {
          tenantId,
          id: 'test',
          roles: ['test-reader'],
        },
        fileEntity: file,
        getConfiguration: jest.fn(),
        params: { fileId: 'test' },
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();

      fileRepositoryMock.get.mockResolvedValueOnce(null);

      const handler = getFile(fileRepositoryMock);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(next).toHaveBeenCalledWith(expect.any(NotFoundError));
    });

    it('can call next with unauthorized.', async () => {
      const req = {
        user: {
          tenantId,
          id: 'test',
          roles: [],
        },
        FileEntity: file,
        getConfiguration: jest.fn(),
        params: { fileId: 'test' },
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();

      fileRepositoryMock.get.mockResolvedValueOnce(file);

      const handler = getFile(fileRepositoryMock);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(next).toHaveBeenCalledWith(expect.any(UnauthorizedUserError));
    });

    it('can scope the lookup to the request tenant', async () => {
      const req = {
        user: { tenantId, id: 'test', roles: ['test-reader'] },
        tenant: { id: tenantId },
        params: { fileId: 'test' },
      };
      const next = jest.fn();

      fileRepositoryMock.get.mockResolvedValueOnce(null);

      const handler = getFile(fileRepositoryMock);
      await handler(req as unknown as Request, {} as Response, next);
      expect(fileRepositoryMock.get).toHaveBeenCalledWith('test', tenantId);
      expect(next).toHaveBeenCalledWith(expect.any(NotFoundError));
    });

    it('can look up without tenant scope for anonymous request', async () => {
      const req = { params: { fileId: 'test' } };
      const next = jest.fn();

      fileRepositoryMock.get.mockResolvedValueOnce(null);

      const handler = getFile(fileRepositoryMock);
      await handler(req as unknown as Request, {} as Response, next);
      expect(fileRepositoryMock.get).toHaveBeenCalledWith('test', undefined);
    });
  });

  describe('downloadFile', () => {
    it('can download file', async () => {
      const req = {
        user: {
          tenantId,
          id: 'test',
          roles: ['test-reader'],
        },
        getConfiguration: jest.fn(),
        query: {},
        fileEntity: file,
        range: jest.fn(() => undefined),
      };
      const res = {
        setHeader: jest.fn(),
        status: jest.fn(),
      };
      const next = jest.fn();

      const stream = Readable.from(['test value']);
      storageProviderMock.readFile.mockResolvedValueOnce(stream);
      fileRepositoryMock.get.mockResolvedValueOnce(file);

      const handler = downloadFile(loggerMock, auditServiceMock);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(storageProviderMock.readFile).toHaveBeenCalledWith(file, 0, file.size - 1);
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store');
    });

    it('can download file that is public', async () => {
      const req = {
        user: {
          tenantId,
          id: 'test',
          roles: ['test-reader'],
        },
        getConfiguration: jest.fn(),
        query: { embed: 'true' },
        fileEntity: publicFile,
        range: jest.fn(() => undefined),
      };
      const res = {
        setHeader: jest.fn(),
        status: jest.fn(),
      };
      const next = jest.fn();

      const stream = Readable.from(['test value']);
      storageProviderMock.readFile.mockResolvedValueOnce(stream);
      fileRepositoryMock.get.mockResolvedValueOnce(publicFile);

      const handler = downloadFile(loggerMock, auditServiceMock);
      await handler(req as unknown as Request, res as unknown as Response, next);

      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'public');
    });

    it('can download image file', async () => {
      const req = {
        user: {
          tenantId,
          id: 'test',
          roles: ['test-reader'],
        },
        getConfiguration: jest.fn(),
        query: {},
        fileEntity: fileImage,
        range: jest.fn(() => undefined),
      };
      const res = {
        setHeader: jest.fn(),
        status: jest.fn(),
      };
      const next = jest.fn();

      const stream = Readable.from(['test value']);
      storageProviderMock.readFile.mockResolvedValueOnce(stream);
      fileRepositoryMock.get.mockResolvedValueOnce(fileImage);

      const handler = downloadFile(loggerMock, auditServiceMock);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store');
    });

    it('can download file video', async () => {
      const req = {
        user: {
          tenantId,
          id: 'test',
          roles: ['test-reader'],
        },
        getConfiguration: jest.fn(),
        query: {},
        fileEntity: fileVideo,
        range: jest.fn(() => undefined),
      };
      const res = {
        setHeader: jest.fn(),
        status: jest.fn(),
      };
      const next = jest.fn();

      const stream = Readable.from(['test value']);
      storageProviderMock.readFile.mockResolvedValueOnce(stream);
      fileRepositoryMock.get.mockResolvedValueOnce(fileVideo);

      const handler = downloadFile(loggerMock, auditServiceMock);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store');
    });

    it('can embed file', async () => {
      const req = {
        user: {
          tenantId,
          id: 'test',
          roles: ['test-reader'],
        },
        getConfiguration: jest.fn(),
        query: {
          embed: 'true',
        },
        fileEntity: file,
        range: jest.fn(() => undefined),
      };
      const res = {
        setHeader: jest.fn(),
        status: jest.fn(),
      };
      const next = jest.fn();

      const stream = Readable.from(['test value']);
      storageProviderMock.readFile.mockResolvedValueOnce(stream);
      fileRepositoryMock.get.mockResolvedValueOnce(file);

      const handler = downloadFile(loggerMock, auditServiceMock);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.setHeader).toHaveBeenCalledWith('Content-Disposition', "inline; filename*=UTF-8''test.txt");
    });

    it('can call next with invalid for not scanned', async () => {
      const req = {
        user: {
          tenantId,
          id: 'test',
          roles: ['test-reader'],
        },
        getConfiguration: jest.fn(),
        query: {},
        fileEntity: new FileEntity(storageProviderMock, fileRepositoryMock, new FileTypeEntity(fileType), {
          tenantId,
          id: 'test',
          filename: 'test.txt',
          securityClassification: 'Public',
          recordId: 'test-123',
          deleted: false,
          scanned: false,
          size: 123,
          created: new Date(),
          createdBy: { id: 'tester', name: 'Tester' },
        }),
        range: jest.fn(() => undefined),
      };
      const res = {
        writeHead: jest.fn(),
      };
      const next = jest.fn();

      const stream = Readable.from(['test value']);
      storageProviderMock.readFile.mockResolvedValueOnce(stream);
      fileRepositoryMock.get.mockResolvedValueOnce(file);

      const handler = downloadFile(loggerMock, auditServiceMock);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(next).toHaveBeenCalledWith(expect.any(InvalidOperationError));
    });

    it('can unsafe download not scanned', async () => {
      const req = {
        user: {
          tenantId,
          id: 'test',
          roles: ['test-reader'],
        },
        getConfiguration: jest.fn(),
        query: { unsafe: 'true' },
        fileEntity: new FileEntity(storageProviderMock, fileRepositoryMock, new FileTypeEntity(fileType), {
          tenantId,
          id: 'test',
          filename: 'test.txt',
          recordId: 'test-123',
          securityClassification: 'Public',
          deleted: false,
          scanned: false,
          size: 123,
          created: new Date(),
          createdBy: { id: 'tester', name: 'Tester' },
        }),
        range: jest.fn(() => undefined),
      };
      const res = {
        status: jest.fn(),
        setHeader: jest.fn(),
      };
      const next = jest.fn();

      const stream = Readable.from(['test value']);
      storageProviderMock.readFile.mockResolvedValueOnce(stream);
      fileRepositoryMock.get.mockResolvedValueOnce(file);

      const handler = downloadFile(loggerMock, auditServiceMock);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.setHeader).toHaveBeenCalled();
    });

    it('can download file with range request', async () => {
      const req = {
        user: {
          tenantId,
          id: 'test',
          roles: ['test-reader'],
        },
        getConfiguration: jest.fn(),
        query: {},
        fileEntity: file,
        range: jest.fn(() => {
          const range = [{ start: 10, end: file.size - 1 }];
          range['type'] = 'bytes';
          return range;
        }),
      };
      const res = {
        setHeader: jest.fn(),
        status: jest.fn(),
      };
      const next = jest.fn();

      const stream = Readable.from(['test value']);
      storageProviderMock.readFile.mockResolvedValueOnce(stream);
      fileRepositoryMock.get.mockResolvedValueOnce(file);

      const handler = downloadFile(loggerMock, auditServiceMock);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(storageProviderMock.readFile).toHaveBeenCalledWith(file, 10, file.size - 1);
      expect(res.status).toHaveBeenCalledWith(206);
      expect(res.setHeader).toHaveBeenCalledWith('Content-Range', `bytes ${10}-${file.size - 1}/${file.size}`);
      expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store');
    });

    it('can call next with invalid operation for unsupported range request', async () => {
      const req = {
        user: {
          tenantId,
          id: 'test',
          roles: ['test-reader'],
        },
        getConfiguration: jest.fn(),
        query: {},
        fileEntity: file,
        range: jest.fn(() => {
          const range = [{ start: 10, end: file.size - 1 }];
          range['type'] = 'kudos';
          return range;
        }),
      };
      const res = {
        setHeader: jest.fn(),
        status: jest.fn(),
      };
      const next = jest.fn();

      const handler = downloadFile(loggerMock, auditServiceMock);
      await handler(req as unknown as Request, res as unknown as Response, next);

      expect(res.status).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledWith(expect.any(InvalidOperationError));
    });

    it('can call next with invalid operation for invalid range request', async () => {
      const req = {
        user: {
          tenantId,
          id: 'test',
          roles: ['test-reader'],
        },
        getConfiguration: jest.fn(),
        query: {},
        fileEntity: file,
        range: jest.fn(() => -1),
      };
      const res = {
        setHeader: jest.fn(),
        status: jest.fn(),
      };
      const next = jest.fn();

      const handler = downloadFile(loggerMock, auditServiceMock);
      await handler(req as unknown as Request, res as unknown as Response, next);

      expect(res.status).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledWith(expect.any(InvalidOperationError));
    });
  });

  describe('deleteFile', () => {
    it('can create handler', () => {
      const handler = deleteFile(apiId, loggerMock, eventServiceMock, auditServiceMock);
      expect(handler).toBeTruthy();
    });

    it('can delete file', async () => {
      const req = {
        user: {
          tenantId,
          id: 'tester',
          roles: ['test-updater'],
        },
        getConfiguration: jest.fn(),
        query: {},
        fileEntity: file,
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();

      fileRepositoryMock.save.mockResolvedValueOnce(file);

      const handler = deleteFile(apiId, loggerMock, eventServiceMock, auditServiceMock);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(res.send).toHaveBeenCalledWith(expect.objectContaining({ deleted: true }));
    });
    it('can delete file without tenant', async () => {
      const req = {
        user: {
          tenantId,
          id: 'tester',
          roles: ['test-updater'],
        },
        getConfiguration: jest.fn(),
        query: {},
        fileEntity: fileWithoutTenant,
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();

      fileRepositoryMock.save.mockResolvedValueOnce(file);

      const handler = deleteFile(apiId, loggerMock, eventServiceMock, auditServiceMock);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(res.send).toHaveBeenCalledWith(expect.objectContaining({ deleted: true }));
    });

    it('fails to delete file and throws error', async () => {
      const req = {
        user: {
          tenantId,
          id: 'tester',
          roles: ['test-updater'],
        },
        getConfiguration: jest.fn(),
        query: {},
        fileEntity: { markForDeletion: jest.fn().mockRejectedValue(new Error('Some error')) },
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();

      const handler = deleteFile(apiId, loggerMock, eventServiceMock, auditServiceMock);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(next).toHaveBeenCalledWith(new Error('Some error'));
    });
  });

  describe('deleteFiles', () => {
    const createFile = (id: string) =>
      new FileEntity(storageProviderMock, fileRepositoryMock, new FileTypeEntity(fileType), {
        tenantId,
        id,
        filename: `${id}.txt`,
        recordId: `record-${id}`,
        deleted: false,
        scanned: true,
        size: 123,
        created: new Date(),
        createdBy: { id: 'tester', name: 'Tester' },
        securityClassification: 'protected a',
      });

    it('can create handler', () => {
      const handler = deleteFiles(apiId, loggerMock, eventServiceMock, auditServiceMock, fileRepositoryMock);
      expect(handler).toBeTruthy();
    });

    it('can call next with not found for a file outside the request tenant', async () => {
      const req = {
        user: { tenantId, id: 'tester', name: 'Tester', roles: ['test-updater'] },
        tenant: { id: tenantId },
        query: { files: 'file-1' },
      };
      const res = { send: jest.fn() };
      const next = jest.fn();

      fileRepositoryMock.get.mockResolvedValueOnce(null);

      const handler = deleteFiles(apiId, loggerMock, eventServiceMock, auditServiceMock, fileRepositoryMock);
      await handler(req as unknown as Request, res as unknown as Response, next);

      expect(fileRepositoryMock.get).toHaveBeenCalledWith('file-1', tenantId);
      expect(next).toHaveBeenCalledWith(expect.any(NotFoundError));
      expect(res.send).not.toHaveBeenCalled();
    });

    it('can delete multiple files from a comma-separated query parameter', async () => {
      const firstFile = createFile('file-1');
      const secondFile = createFile('file-2');
      const req = {
        user: {
          tenantId,
          id: 'tester',
          name: 'Tester',
          roles: ['test-updater'],
        },
        query: { files: 'file-1,file-2' },
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();

      fileRepositoryMock.get.mockResolvedValueOnce(firstFile).mockResolvedValueOnce(secondFile);
      fileRepositoryMock.save.mockResolvedValue(file);

      const handler = deleteFiles(apiId, loggerMock, eventServiceMock, auditServiceMock, fileRepositoryMock);
      await handler(req as unknown as Request, res as unknown as Response, next);

      expect(fileRepositoryMock.get).toHaveBeenCalledWith('file-1', undefined);
      expect(fileRepositoryMock.get).toHaveBeenCalledWith('file-2', undefined);
      expect(res.send).toHaveBeenCalledWith({
        deleted: true,
        results: [
          { id: 'file-1', deleted: true },
          { id: 'file-2', deleted: true },
        ],
      });
      expect(eventServiceMock.send).toHaveBeenCalledTimes(2);
    });

    it('can delete multiple files from repeated query parameter', async () => {
      const firstFile = createFile('file-1');
      const secondFile = createFile('file-2');
      const req = {
        user: {
          tenantId,
          id: 'tester',
          name: 'Tester',
          roles: ['test-updater'],
        },
        query: { files: ['file-1', 'file-2'] },
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();

      fileRepositoryMock.get.mockResolvedValueOnce(firstFile).mockResolvedValueOnce(secondFile);
      fileRepositoryMock.save.mockResolvedValue(file);

      const handler = deleteFiles(apiId, loggerMock, eventServiceMock, auditServiceMock, fileRepositoryMock);
      await handler(req as unknown as Request, res as unknown as Response, next);

      expect(fileRepositoryMock.get).toHaveBeenCalledWith('file-1', undefined);
      expect(fileRepositoryMock.get).toHaveBeenCalledWith('file-2', undefined);
      expect(res.send).toHaveBeenCalledWith(expect.objectContaining({ deleted: true }));
    });

    it('fails when no file IDs are specified', async () => {
      const req = {
        user: {
          tenantId,
          id: 'tester',
          name: 'Tester',
          roles: ['test-updater'],
        },
        query: { files: '[]' },
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();

      const handler = deleteFiles(apiId, loggerMock, eventServiceMock, auditServiceMock, fileRepositoryMock);
      await handler(req as unknown as Request, res as unknown as Response, next);

      expect(next).toHaveBeenCalledWith(expect.any(InvalidOperationError));
    });

    it('fails when a file cannot be found', async () => {
      const req = {
        user: {
          tenantId,
          id: 'tester',
          name: 'Tester',
          roles: ['test-updater'],
        },
        query: { files: '[missing-file]' },
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();

      fileRepositoryMock.get.mockResolvedValueOnce(null);

      const handler = deleteFiles(apiId, loggerMock, eventServiceMock, auditServiceMock, fileRepositoryMock);
      await handler(req as unknown as Request, res as unknown as Response, next);

      expect(next).toHaveBeenCalledWith(expect.any(NotFoundError));
    });
  });

  describe('fileOperation', () => {
    it('can create handler', () => {
      const handler = fileOperation(apiId, loggerMock, eventServiceMock, auditServiceMock);
      expect(handler).toBeTruthy();
    });

    it('can copy file', async () => {
      const req = {
        user: {
          tenantId,
          id: 'tester',
          roles: ['test-updater'],
        },
        getConfiguration: jest.fn(),
        query: {},
        fileEntity: file,
        body: {
          operation: 'copy',
        },
      };

      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();

      fileRepositoryMock.save.mockImplementation((e) => Promise.resolve(e));
      storageProviderMock.copyFile.mockResolvedValueOnce(true);

      const handler = fileOperation(apiId, loggerMock, eventServiceMock, auditServiceMock);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(res.send).toHaveBeenCalledWith(
        expect.objectContaining({ id: expect.any(String), filename: file.filename }),
      );
      expect(eventServiceMock.send).toHaveBeenCalled();
      expect(storageProviderMock.copyFile).toHaveBeenCalledTimes(1);
    });

    it('can copy file with filename and type', async () => {
      const req = {
        user: {
          tenantId,
          id: 'tester',
          roles: ['test-updater'],
        },
        getConfiguration: jest.fn(),
        query: {},
        fileEntity: file,
        body: {
          operation: 'copy',
          filename: 'my copy',
          type: 'new-type',
        },
      };

      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();

      req.getConfiguration.mockResolvedValueOnce({
        'new-type': new FileTypeEntity({
          tenantId,
          id: 'new-type',
          name: 'New Type',
          anonymousRead: true,
          readRoles: [],
          updateRoles: ['test-updater'],
        }),
      });

      fileRepositoryMock.save.mockImplementation((e) => Promise.resolve(e));
      storageProviderMock.copyFile.mockResolvedValueOnce(true);

      const handler = fileOperation(apiId, loggerMock, eventServiceMock, auditServiceMock);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(res.send).toHaveBeenCalledWith(
        expect.objectContaining({ id: expect.any(String), filename: req.body.filename }),
      );
      expect(eventServiceMock.send).toHaveBeenCalled();
      expect(storageProviderMock.copyFile).toHaveBeenCalledTimes(1);
    });

    it('can call next with not found for unrecognized type', async () => {
      const req = {
        user: {
          tenantId,
          id: 'tester',
          roles: ['test-updater'],
        },
        getConfiguration: jest.fn(),
        query: {},
        fileEntity: file,
        body: {
          operation: 'copy',
          filename: 'my copy',
          type: 'new-type',
        },
      };

      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();

      req.getConfiguration.mockResolvedValueOnce({});

      const handler = fileOperation(apiId, loggerMock, eventServiceMock, auditServiceMock);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(res.send).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledWith(expect.any(NotFoundError));
    });

    it('can call next with invalid operation for a type without tenant context', async () => {
      const req = {
        user: {
          tenantId,
          id: 'tester',
          roles: ['test-updater'],
        },
        getConfiguration: jest.fn(),
        query: {},
        fileEntity: file,
        body: {
          operation: 'copy',
          type: 'platform-type',
        },
      };

      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();

      req.getConfiguration.mockResolvedValueOnce({
        'platform-type': new FileTypeEntity({
          id: 'platform-type',
          name: 'Platform Type',
          anonymousRead: false,
          readRoles: [],
          updateRoles: ['test-updater'],
        } as FileType),
      });

      const handler = fileOperation(apiId, loggerMock, eventServiceMock, auditServiceMock);
      await handler(req as unknown as Request, res as unknown as Response, next);
      expect(res.send).not.toHaveBeenCalled();
      expect(storageProviderMock.copyFile).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledWith(expect.any(InvalidOperationError));
    });

    it('can call next with invalid operation for unknown operation', async () => {
      const req = {
        user: {
          tenantId,
          id: 'tester',
          roles: ['test-updater'],
        },
        getConfiguration: jest.fn(),
        query: {},
        fileEntity: file,
        body: {
          operation: 'noop',
        },
      };
      const res = {
        send: jest.fn(),
      };
      const next = jest.fn();

      const handler = fileOperation(apiId, loggerMock, eventServiceMock, auditServiceMock);
      await handler(req as unknown as Request, res as unknown as Response, next);

      expect(next).toBeCalledWith(expect.any(InvalidOperationError));
    });
  });

  describe('metrics', () => {
    const metricsMock: jest.Mocked<FileMetrics> = {
      recordUpload: jest.fn(),
      recordUploadFailure: jest.fn(),
      recordDownload: jest.fn(),
      recordDeletion: jest.fn(),
    };
    const user = { tenantId, id: 'tester', name: 'Tester', roles: ['test-updater', 'test-reader'] };
    const createFile = (values: Partial<FileRecord> = {}) =>
      new FileEntity(storageProviderMock, fileRepositoryMock, new FileTypeEntity(fileType), {
        tenantId,
        id: 'metrics-file',
        filename: 'test.txt',
        recordId: 'test-123',
        deleted: false,
        scanned: true,
        size: 10,
        created: new Date(),
        createdBy: { id: 'tester', name: 'Tester' },
        ...values,
      });
    const createResponse = () =>
      Object.assign(
        new Writable({
          write(_chunk, _encoding, callback) {
            callback();
          },
        }),
        { setHeader: jest.fn(), status: jest.fn() },
      );

    beforeEach(() => {
      jest.clearAllMocks();
    });

    it('counts an upload once the file is stored', () => {
      const uploaded = createFile();
      const req = { user, fileEntity: uploaded };

      uploadFile(apiId, loggerMock, eventServiceMock, auditServiceMock, metricsMock)(
        req as unknown as Request,
        { send: jest.fn() } as unknown as Response,
        jest.fn(),
      );

      expect(metricsMock.recordUpload).toHaveBeenCalledWith(uploaded, 'upload');
      expect(metricsMock.recordUploadFailure).not.toHaveBeenCalled();
    });

    it('counts an upload without a file as a failure and not an upload', () => {
      const req = { user, tenant: { id: tenantId } };

      uploadFile(apiId, loggerMock, eventServiceMock, auditServiceMock, metricsMock)(
        req as unknown as Request,
        { send: jest.fn() } as unknown as Response,
        jest.fn(),
      );

      expect(metricsMock.recordUploadFailure).toHaveBeenCalledWith(
        tenantId,
        undefined,
        expect.any(InvalidOperationError),
      );
      expect(metricsMock.recordUpload).not.toHaveBeenCalled();
    });

    it('counts a download with its length after the stream completes', async () => {
      const downloaded = createFile();
      const req = { user, query: {}, fileEntity: downloaded, range: jest.fn(() => undefined), method: 'GET' };
      storageProviderMock.readFile.mockResolvedValueOnce(Readable.from(['0123456789']));

      await downloadFile(loggerMock, auditServiceMock, metricsMock)(
        req as unknown as Request,
        createResponse() as unknown as Response,
        jest.fn(),
      );

      expect(metricsMock.recordDownload).toHaveBeenCalledWith(downloaded, 10);
    });

    it('counts the range length of a ranged download', async () => {
      const downloaded = createFile();
      const range = Object.assign([{ start: 2, end: 5 }], { type: 'bytes' });
      const req = { user, query: {}, fileEntity: downloaded, range: jest.fn(() => range), method: 'GET' };
      storageProviderMock.readFile.mockResolvedValueOnce(Readable.from(['2345']));

      await downloadFile(loggerMock, auditServiceMock, metricsMock)(
        req as unknown as Request,
        createResponse() as unknown as Response,
        jest.fn(),
      );

      expect(metricsMock.recordDownload).toHaveBeenCalledWith(downloaded, 4);
    });

    it('does not count a download whose stream fails', async () => {
      const req = { user, query: {}, fileEntity: createFile(), range: jest.fn(() => undefined), method: 'GET' };
      const stream = new Readable({
        read() {
          this.destroy(new Error('Connection reset'));
        },
      });
      storageProviderMock.readFile.mockResolvedValueOnce(stream);

      await downloadFile(loggerMock, auditServiceMock, metricsMock)(
        req as unknown as Request,
        createResponse() as unknown as Response,
        jest.fn(),
      );

      expect(metricsMock.recordDownload).not.toHaveBeenCalled();
    });

    it('does not count a HEAD request as a download', async () => {
      const req = { user, query: {}, fileEntity: createFile(), range: jest.fn(() => undefined), method: 'HEAD' };
      storageProviderMock.readFile.mockResolvedValueOnce(Readable.from(['0123456789']));

      await downloadFile(loggerMock, auditServiceMock, metricsMock)(
        req as unknown as Request,
        createResponse() as unknown as Response,
        jest.fn(),
      );

      expect(metricsMock.recordDownload).not.toHaveBeenCalled();
    });

    it('counts an explicit deletion', async () => {
      const deleted = createFile();
      fileRepositoryMock.save.mockResolvedValueOnce(deleted);

      await deleteFile(apiId, loggerMock, eventServiceMock, auditServiceMock, metricsMock)(
        { user, fileEntity: deleted } as unknown as Request,
        { send: jest.fn() } as unknown as Response,
        jest.fn(),
      );

      expect(metricsMock.recordDeletion).toHaveBeenCalledWith(deleted, 'explicit');
    });

    it('does not count a file already marked for deletion again', async () => {
      const deleted = createFile({ deleted: true });
      fileRepositoryMock.save.mockResolvedValueOnce(deleted);

      await deleteFile(apiId, loggerMock, eventServiceMock, auditServiceMock, metricsMock)(
        { user, fileEntity: deleted } as unknown as Request,
        { send: jest.fn() } as unknown as Response,
        jest.fn(),
      );

      expect(metricsMock.recordDeletion).not.toHaveBeenCalled();
    });

    it('does not count a deletion that fails to save', async () => {
      fileRepositoryMock.save.mockRejectedValueOnce(new Error('Database unavailable'));

      await deleteFile(apiId, loggerMock, eventServiceMock, auditServiceMock, metricsMock)(
        { user, fileEntity: createFile() } as unknown as Request,
        { send: jest.fn() } as unknown as Response,
        jest.fn(),
      );

      expect(metricsMock.recordDeletion).not.toHaveBeenCalled();
    });

    it('counts each file of a multiple file deletion', async () => {
      const first = createFile({ id: 'file-1' });
      const second = createFile({ id: 'file-2' });
      fileRepositoryMock.get.mockResolvedValueOnce(first).mockResolvedValueOnce(second);
      fileRepositoryMock.save.mockImplementation((e) => Promise.resolve(e));

      await deleteFiles(apiId, loggerMock, eventServiceMock, auditServiceMock, fileRepositoryMock, metricsMock)(
        { user, query: { files: 'file-1,file-2' } } as unknown as Request,
        { send: jest.fn() } as unknown as Response,
        jest.fn(),
      );

      expect(metricsMock.recordDeletion).toHaveBeenCalledWith(first, 'explicit');
      expect(metricsMock.recordDeletion).toHaveBeenCalledWith(second, 'explicit');
    });

    it('counts a copy as an upload from copy', async () => {
      fileRepositoryMock.save.mockImplementation((e) => Promise.resolve(e));
      storageProviderMock.copyFile.mockResolvedValueOnce(true);

      await fileOperation(apiId, loggerMock, eventServiceMock, auditServiceMock, metricsMock)(
        { user, fileEntity: createFile(), body: { operation: 'copy' } } as unknown as Request,
        { send: jest.fn() } as unknown as Response,
        jest.fn(),
      );

      expect(metricsMock.recordUpload).toHaveBeenCalledWith(expect.any(FileEntity), 'copy');
    });

    it('does not count a failed copy', async () => {
      fileRepositoryMock.save.mockImplementation((e) => Promise.resolve(e));
      storageProviderMock.copyFile.mockResolvedValueOnce(false);
      storageProviderMock.deleteFile.mockResolvedValueOnce(true);

      await fileOperation(apiId, loggerMock, eventServiceMock, auditServiceMock, metricsMock)(
        { user, fileEntity: createFile(), body: { operation: 'copy' } } as unknown as Request,
        { send: jest.fn() } as unknown as Response,
        jest.fn(),
      );

      expect(metricsMock.recordUpload).not.toHaveBeenCalled();
    });
  });
});

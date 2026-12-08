import {
  AdspId,
  AuditService,
  benchmark,
  DomainEvent,
  EventService,
  isAllowedUser,
  startBenchmark,
  UnauthorizedUserError,
  User,
  formatUserForLog,
} from '@abgov/adsp-service-sdk';
import {
  assertAuthenticatedHandler,
  NotFoundError,
  InvalidOperationError,
  createValidationHandler,
  decodeAfter,
} from '@core-services/core-common';
import { Request, RequestHandler, Response, Router } from 'express';
import { body, param, query } from 'express-validator';
import { pipeline } from 'stream/promises';
import validator from 'validator';
import { Logger } from 'winston';
import { FileRepository } from '../repository';
import { createUpload, uploadSingleFile } from './upload';
import {
  FileDeletedAuditAction,
  FileDownloadedAuditAction,
  FileUnsafeDownloadedAuditAction,
  FileUploadedAuditAction,
  toFileAuditActor,
  toFileAuditDetails,
} from '../audit';
import { fileDeleted, fileUploaded } from '../events';
import { ServiceConfiguration } from '../configuration';
import { FileStorageProvider } from '../storage';
import { DirectoryServiceRoles, FileCriteria } from '../types';
import { mapFile, mapFileType } from '../mapper';
import { disabledFileMetrics, FileMetrics } from '../metrics';
import { FileEntity, FileTypeEntity } from '../model';

interface FileRouterProps {
  apiId: AdspId;
  logger: Logger;
  storageProvider: FileStorageProvider;
  fileRepository: FileRepository;
  eventService: EventService;
  auditService: AuditService;
  metrics?: FileMetrics;
}

export const getTypes: RequestHandler = async (req, res, next) => {
  try {
    const user = req.user;
    const configuration = await req.getConfiguration<ServiceConfiguration, ServiceConfiguration>();

    res.send(
      Object.values(configuration)
        .filter((t) => t.canAccess(user))
        .map(mapFileType),
    );
  } catch (err) {
    next(err);
  }
};

export function getType(_logger: Logger): RequestHandler {
  return async (req, res, next) => {
    try {
      const user = req.user;
      const { fileTypeId } = req.params;
      const configuration = await req.getConfiguration<ServiceConfiguration, ServiceConfiguration>();

      const entity = configuration?.[fileTypeId];
      if (!entity) {
        throw new NotFoundError('File Type', fileTypeId);
      } else if (!entity.canAccess(user)) {
        throw new UnauthorizedUserError('Access file type', user);
      }
      res.send(mapFileType(entity));
    } catch (err) {
      next(err);
    }
  };
}

export function getFiles(apiId: AdspId, repository: FileRepository): RequestHandler {
  return async (req, res, next) => {
    try {
      const end = startBenchmark(req, 'operation-handler-time');

      const user = req.user;
      const tenantId = req.tenant?.id;
      if (!tenantId) {
        throw new InvalidOperationError('Cannot get files without a tenant context.');
      }

      const { top: topValue, after, criteria: criteriaValue } = req.query;
      const top = topValue ? parseInt(topValue as string) : 50;
      let criteria: FileCriteria = criteriaValue ? JSON.parse(criteriaValue as string) : {};
      criteria = {
        ...criteria,
        deleted: false,
      };

      const files = await repository.find(tenantId, top, after as string, criteria);

      end();
      res.send({
        page: files.page,
        results: files.results.filter((r) => r.canAccess(user)).map((f) => mapFile(apiId, f)),
      });
    } catch (err) {
      next(err);
    }
  };
}

export function uploadFile(
  apiId: AdspId,
  logger: Logger,
  eventService: EventService,
  auditService: AuditService,
  metrics: FileMetrics = disabledFileMetrics,
): RequestHandler {
  return async (req, res, next) => {
    try {
      const user = req.user;
      const fileEntity = req.fileEntity;

      if (!fileEntity) {
        const err = new InvalidOperationError('No file uploaded.');
        metrics.recordUploadFailure(req.tenant?.id, req.uploadFileTypeId, err);
        throw err;
      }

      // Start of the handling happens in the upload (multer storage engine).
      benchmark(req, 'operation-handler-time');
      metrics.recordUpload(fileEntity, 'upload');
      const mappedFile = mapFile(apiId, fileEntity);

      res.send(mappedFile);

      eventService.send(fileUploaded(apiId, user, fileEntity));
      // Recorded on upload even though the virus scan is pending; the scan result is recorded separately.
      void auditService.record(FileUploadedAuditAction, toFileAuditDetails(toFileAuditActor(user), fileEntity));

      logger.info(
        `File '${fileEntity.filename}' (ID: ${fileEntity.id}) uploaded by ${formatUserForLog(user)}.`,
        {
          context: 'file-router',
          tenant: fileEntity.tenantId?.toString(),
          user: formatUserForLog(user),
        },
      );
    } catch (err) {
      next(err);
    }
  };
}

export function getFile(repository: FileRepository, ...roles: string[]): RequestHandler {
  return async (req, _res, next) => {
    try {
      const end = startBenchmark(req, 'get-entity-time');

      const user = req.user;
      const { fileId } = req.params;

      // Scope to the request tenant when there is one; anonymous requests (e.g. public download) have no tenant context.
      const fileEntity = await repository.get(fileId, req.tenant?.id);

      if (!fileEntity) {
        throw new NotFoundError('File', fileId);
      } else if (!fileEntity.canAccess(user) && !isAllowedUser(user, fileEntity.tenantId, roles, true)) {
        throw new UnauthorizedUserError('read file', user);
      }

      req.fileEntity = fileEntity;

      // This is to record the timing metric against the tenant of the file for anonymous download.
      if (!req.tenant) {
        req.tenant = { id: fileEntity.tenantId, name: null, realm: null };
      }

      end();
      next();
    } catch (err) {
      next(err);
    }
  };
}

// This is from mozilla example of RFC 5987 encode; not sure why it's not a standard function.
function encodeRFC5987(value: string) {
  return encodeURIComponent(value)
    .replace(/['()]/g, escape)
    .replace(/\*/g, '%2A')
    .replace(/%(?:7C|60|5E)/g, unescape);
}

type Range = {
  type: string;
} & [
  {
    start: number;
    end: number;
  },
];

export function downloadFile(
  logger: Logger,
  auditService: AuditService,
  metrics: FileMetrics = disabledFileMetrics,
): RequestHandler {
  return async (req, res, next) => {
    try {
      const end = startBenchmark(req, 'operation-handler-time');

      const user = req.user;
      const { unsafe, embed } = req.query;
      const fileEntity = req.fileEntity;
      if (unsafe !== 'true' && !fileEntity.scanned) {
        throw new InvalidOperationError('File scan pending.');
      }

      let fileStart: number,
        fileEnd: number,
        length = fileEntity.size;
      const range = req.range(fileEntity.size, { combine: true }) as unknown as Range;
      if (Array.isArray(range) && range.length === 1 && range.type === 'bytes') {
        fileStart = range[0].start;
        fileEnd = range[0].end;
        length = fileEnd - fileStart + 1;
      } else if (range) {
        throw new InvalidOperationError('Specified range value is not supported.');
      }

      const stream = await fileEntity.readFile(user, fileStart, fileEnd);
      // A file that is not scanned can only be read here with unsafe=true, i.e. the virus scan is bypassed.
      void auditService.record(
        fileEntity.scanned ? FileDownloadedAuditAction : FileUnsafeDownloadedAuditAction,
        toFileAuditDetails(
          toFileAuditActor(user),
          fileEntity,
          length !== fileEntity.size ? { range: { start: fileStart, end: fileEnd } } : {},
        ),
      );

      stream.on('end', () => {
        logger.debug(`Ending streaming of file '${fileEntity.filename}' (ID: ${fileEntity.id}) from source.`, {
          context: 'file-router',
          tenant: fileEntity.tenantId?.toString(),
          user: formatUserForLog(user),
        });
      });

      end();

      if (length === fileEntity.size) {
        res.status(200);
      } else {
        res.status(206);
        res.setHeader(
          'Content-Range',
          `bytes ${typeof fileStart !== 'number' ? '' : fileStart}-${typeof fileEnd !== 'number' ? '' : fileEnd}/${
            fileEntity.size
          }`,
        );
      }
      res.setHeader('Content-Type', validateMimeType(fileEntity.mimeType));
      res.setHeader('Content-Length', length);
      res.setHeader('Accept-Ranges', 'bytes');

      if (embed === 'true') {
        res.setHeader('Cache-Control', fileEntity.type?.anonymousRead ? 'public' : 'no-store');
        res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeRFC5987(fileEntity.filename)}`);
      } else {
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeRFC5987(fileEntity.filename)}`);
      }

      if (isSupportedVideoType(fileEntity.mimeType)) {
        res.setHeader('Connection', 'keep-alive');
      }

      try {
        // Catch and handle pipeline exception since the response is inflight and
        // it's too late to use the regular request error handler to set a status code.
        await pipeline(stream, res);
        // HEAD responses have no body, so nothing was delivered.
        if (req.method !== 'HEAD') {
          metrics.recordDownload(fileEntity, length);
        }
      } catch (err) {
        logger.warn(
          `Stream pipeline of file '${fileEntity.filename}' (ID: ${fileEntity.id}) encountered error: ${err}`,
          {
            context: 'file-router',
            tenant: fileEntity.tenantId?.toString(),
            user: formatUserForLog(user),
          },
        );
      }
    } catch (err) {
      next(err);
    }
  };
}
function validateMimeType(mimeType: string) {
  if (!mimeType) return 'application/octet-stream';

  // Need to add base64 to the end of the mime so that the pdf can embed the svg correctly.
  if (mimeType.indexOf('image/svg+xml') >= 0) {
    mimeType = `${mimeType};base64`;
  }
  return mimeType;
}

function isSupportedVideoType(mimeType: string): boolean {
  // supporting mp4, avi, or mov
  return mimeType === 'video/mp4' || mimeType === 'video/x-msvideo' || mimeType === 'video/quicktime';
}

export function deleteFile(
  apiId: AdspId,
  logger: Logger,
  eventService: EventService,
  auditService: AuditService,
  metrics: FileMetrics = disabledFileMetrics,
): RequestHandler {
  return async (req, res, next) => {
    try {
      const end = startBenchmark(req, 'operation-handler-time');

      const user = req.user;
      const fileEntity = req.fileEntity;
      await markFileForDeletion(user, fileEntity, metrics);
      sendFileDeletedEvent(apiId, logger, eventService, auditService, user, fileEntity);

      end();
      res.send({ deleted: fileEntity.deleted });
    } catch (err) {
      next(err);
    }
  };
}

function parseFileIds(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.flatMap((item) => parseFileIds(item));
  }

  if (typeof value !== 'string') {
    return [];
  }

  const trimmedValue = value.trim();
  if (!trimmedValue) {
    return [];
  }

  if (trimmedValue.startsWith('[') && trimmedValue.endsWith(']')) {
    try {
      const parsedValue = JSON.parse(trimmedValue);
      if (Array.isArray(parsedValue)) {
        return parsedValue.flatMap((item) => parseFileIds(item));
      }
    } catch {
      // The documented query format does not quote file IDs, so fall through to comma parsing.
    }

    return trimmedValue
      .slice(1, -1)
      .split(',')
      .map((fileId) => fileId.trim().replace(/^["']|["']$/g, ''))
      .filter(Boolean);
  }

  return trimmedValue
    .split(',')
    .map((fileId) => fileId.trim().replace(/^["']|["']$/g, ''))
    .filter(Boolean);
}

// A repeated delete of a file already marked for deletion is not counted again.
async function markFileForDeletion(user: User, fileEntity: FileEntity, metrics: FileMetrics): Promise<void> {
  const alreadyDeleted = fileEntity.deleted;
  await fileEntity.markForDeletion(user);
  if (!alreadyDeleted) {
    metrics.recordDeletion(fileEntity, 'explicit');
  }
}

function sendFileDeletedEvent(
  apiId: AdspId,
  logger: Logger,
  eventService: EventService,
  auditService: AuditService,
  user: User,
  fileEntity: FileEntity,
) {
  logger.info(
    `File '${fileEntity.filename}' (ID: ${fileEntity.id}) marked for deletion by ` +
      `${formatUserForLog(user)}.`,
    {
      context: 'file-router',
      tenant: fileEntity.tenantId?.toString(),
      user: formatUserForLog(user),
    },
  );

  eventService.send(fileDeleted(apiId, user, fileEntity));
  void auditService.record(FileDeletedAuditAction, toFileAuditDetails(toFileAuditActor(user), fileEntity));
}

export function deleteFiles(
  apiId: AdspId,
  logger: Logger,
  eventService: EventService,
  auditService: AuditService,
  repository: FileRepository,
  metrics: FileMetrics = disabledFileMetrics,
): RequestHandler {
  return async (req, res, next) => {
    try {
      const end = startBenchmark(req, 'operation-handler-time');
      const user = req.user;
      const fileIds = parseFileIds(req.query.files);

      if (fileIds.length === 0) {
        throw new InvalidOperationError('At least one file ID must be specified for deletion.');
      }

      const results = [];
      for (const fileId of fileIds) {
        const fileEntity = await repository.get(fileId, req.tenant?.id);
        if (!fileEntity) {
          throw new NotFoundError('File', fileId);
        }

        await markFileForDeletion(user, fileEntity, metrics);
        sendFileDeletedEvent(apiId, logger, eventService, auditService, user, fileEntity);
        results.push({ id: fileEntity.id, deleted: fileEntity.deleted });
      }

      end();
      res.send({ deleted: results.every((result) => result.deleted), results });
    } catch (err) {
      next(err);
    }
  };
}

export function fileOperation(
  apiId: AdspId,
  logger: Logger,
  eventService: EventService,
  auditService: AuditService,
  metrics: FileMetrics = disabledFileMetrics,
): RequestHandler {
  return async (req, res, next) => {
    try {
      const end = startBenchmark(req, 'operation-handler-time');

      const user = req.user;
      const { operation } = req.body;
      const fileEntity = req.fileEntity;

      let result: unknown, event: DomainEvent;
      switch (operation) {
        case 'copy': {
          const { filename, type, recordId } = req.body;
          let fileType: FileTypeEntity = null;
          if (type) {
            const configuration = await req.getConfiguration<ServiceConfiguration, ServiceConfiguration>();
            fileType = configuration?.[type];
            if (!fileType) {
              throw new NotFoundError('File Type', type);
            }

            if (!fileType.tenantId) {
              throw new InvalidOperationError('Cannot copy file without tenant context.');
            }
          }

          const copy = await fileEntity.copy(user, filename, fileType, recordId);
          metrics.recordUpload(copy, 'copy');
          result = mapFile(apiId, copy);
          event = fileUploaded(apiId, user, copy);
          void auditService.record(
            FileUploadedAuditAction,
            toFileAuditDetails(toFileAuditActor(user), copy, { sourceFileId: fileEntity.id }),
          );

          logger.info(
            `File '${fileEntity.filename}' (ID: ${fileEntity.id}) copied to '${copy.filename}' (ID: ${copy.id}) by ` +
              `${formatUserForLog(user)}.`,
            {
              context: 'file-router',
              tenant: fileEntity.tenantId?.toString(),
              user: formatUserForLog(user),
            },
          );
          break;
        }
        default:
          throw new InvalidOperationError(`File operation '${operation}' not recognized.`);
      }

      end();
      res.send(result);

      if (event) {
        eventService.send(event);
      }
    } catch (err) {
      next(err);
    }
  };
}

export const createFileRouter = ({
  apiId,
  logger,
  storageProvider,
  fileRepository,
  eventService,
  auditService,
  metrics = disabledFileMetrics,
}: FileRouterProps): Router => {
  const upload = createUpload({ logger, storageProvider, fileRepository });
  const fileRouter = Router();

  fileRouter.get('/types', assertAuthenticatedHandler, getTypes);
  fileRouter.get('/types/:fileTypeId', assertAuthenticatedHandler, getType(logger));

  fileRouter.get(
    '/files',
    assertAuthenticatedHandler,
    createValidationHandler(
      query('top').optional().isInt({ min: 1, max: 5000 }),
      query('after')
        .optional()
        .isString()
        .custom((val) => {
          return !isNaN(decodeAfter(val));
        }),
      query('criteria')
        .optional()
        .custom(async (value) => {
          const criteria = JSON.parse(value);

          if (criteria?.lastAccessedBefore !== undefined) {
            if (!validator.isISO8601(criteria?.lastAccessedBefore)) {
              throw new InvalidOperationError('lastAccessedBefore requires ISO-8061 date string.');
            }
          }
          if (criteria?.lastAccessedAfter !== undefined) {
            if (!validator.isISO8601(criteria?.lastAccessedAfter)) {
              throw new InvalidOperationError('lastAccessedBefore requires ISO-8061 date string.');
            }
          }
        }),
    ),
    getFiles(apiId, fileRepository),
  );
  fileRouter.post(
    '/files',
    assertAuthenticatedHandler,
    uploadSingleFile(upload, metrics),
    uploadFile(apiId, logger, eventService, auditService, metrics),
  );
  fileRouter.delete(
    '/files',
    assertAuthenticatedHandler,
    createValidationHandler(
      query('files')
        .exists()
        .custom((value) => {
          const fileIds = parseFileIds(value);
          if (fileIds.length === 0) {
            throw new InvalidOperationError('At least one file ID must be specified for deletion.');
          }

          if (!fileIds.every((fileId) => validator.isUUID(fileId))) {
            throw new InvalidOperationError('files must contain valid file IDs.');
          }

          return true;
        }),
    ),
    deleteFiles(apiId, logger, eventService, auditService, fileRepository, metrics),
  );

  fileRouter.get(
    '/files/:fileId',
    createValidationHandler(param('fileId').isUUID()),
    getFile(fileRepository, DirectoryServiceRoles.ResourceResolver),
    (req: Request, res: Response) => res.send(mapFile(apiId, req.fileEntity)),
  );
  fileRouter.delete(
    '/files/:fileId',
    assertAuthenticatedHandler,
    createValidationHandler(param('fileId').isUUID()),
    getFile(fileRepository),
    deleteFile(apiId, logger, eventService, auditService, metrics),
  );
  fileRouter.post(
    '/files/:fileId',
    assertAuthenticatedHandler,
    createValidationHandler(
      param('fileId').isUUID(),
      body('operation').isIn(['copy']),
      body('type').optional({ nullable: true }).isString().isLength({ min: 1, max: 50 }),
      body('filename').optional({ nullable: true }).isString(),
      body('recordId').optional({ nullable: true }).isString(),
    ),
    getFile(fileRepository),
    fileOperation(apiId, logger, eventService, auditService, metrics),
  );

  fileRouter.get(
    '/files/:fileId/download',
    createValidationHandler(
      param('fileId').isUUID(),
      query('unsafe').optional().isBoolean(),
      query('embed').optional().isBoolean(),
    ),
    getFile(fileRepository),
    downloadFile(logger, auditService, metrics),
  );

  return fileRouter;
};

import type { AdspId } from '@abgov/adsp-service-sdk';
import type { Attributes, Meter } from '@opentelemetry/api';
import type { Logger } from 'winston';
import type { FileEntity } from './model';

export type UploadSource = 'upload' | 'copy';
export type DeletionReason = 'explicit' | 'retention';
type UploadFailureReason = 'client' | 'server';

export const UNKNOWN_FILE_TYPE = 'unknown';
export const STORED_FILES_REFRESH_INTERVAL_MS = 15 * 60 * 1000;

export interface FileMetrics {
  recordUpload(file: FileEntity, source: UploadSource): void;
  recordUploadFailure(tenantId: AdspId | undefined, fileTypeId: string | undefined, err: unknown): void;
  recordDownload(file: FileEntity, bytes: number): void;
  recordDeletion(file: FileEntity, reason: DeletionReason): void;
}

export interface StoredFileTotal {
  tenantId: string;
  typeId: string;
  files: number;
  bytes: number;
}

export interface StoredFileRepository {
  getStoredTotals(): Promise<StoredFileTotal[]>;
}

// Label with the bare tenant id (last segment of the tenant URN) so values are safe in PromQL regex matchers.
export function toTenantLabel(tenantId: AdspId | string): string {
  const value = tenantId.toString();
  return value.substring(value.lastIndexOf('/') + 1);
}

function toFailureReason(err: unknown): UploadFailureReason {
  const statusCode = (err as { extra?: { statusCode?: unknown } })?.extra?.statusCode;
  return typeof statusCode === 'number' && statusCode < 500 ? 'client' : 'server';
}

function fileAttributes(file: FileEntity): Attributes | undefined {
  if (!file?.tenantId) {
    return undefined;
  }
  return {
    adsp_tenant_id: toTenantLabel(file.tenantId),
    file_type_id: file.type?.id ?? file.typeId ?? UNKNOWN_FILE_TYPE,
  };
}

export function createFileMetrics(meter: Meter | undefined): FileMetrics {
  const uploads = meter?.createCounter('adsp.file.uploads', {
    description: 'Files stored by upload or copy.',
    unit: '{file}',
  });
  const uploadBytes = meter?.createCounter('adsp.file.upload.bytes', {
    description: 'Stored size of files stored by upload or copy.',
    unit: 'By',
  });
  const uploadFailures = meter?.createCounter('adsp.file.upload.failures', {
    description: 'Rejected or failed uploads.',
    unit: '{upload}',
  });
  const downloads = meter?.createCounter('adsp.file.downloads', {
    description: 'Downloads whose content stream completed.',
    unit: '{download}',
  });
  const downloadBytes = meter?.createCounter('adsp.file.download.bytes', {
    description: 'Bytes delivered by completed downloads.',
    unit: 'By',
  });
  const deletions = meter?.createCounter('adsp.file.deletions', {
    description: 'Files marked for deletion.',
    unit: '{file}',
  });
  const deletionBytes = meter?.createCounter('adsp.file.deletion.bytes', {
    description: 'Size of files marked for deletion.',
    unit: 'By',
  });

  return {
    recordUpload: (file, source) => {
      const attributes = fileAttributes(file);
      if (attributes) {
        uploads?.add(1, { ...attributes, source });
        uploadBytes?.add(file.size ?? 0, { ...attributes, source });
      }
    },
    recordUploadFailure: (tenantId, fileTypeId, err) => {
      if (tenantId) {
        uploadFailures?.add(1, {
          adsp_tenant_id: toTenantLabel(tenantId),
          file_type_id: fileTypeId ?? UNKNOWN_FILE_TYPE,
          reason: toFailureReason(err),
        });
      }
    },
    recordDownload: (file, bytes) => {
      const attributes = fileAttributes(file);
      if (attributes) {
        downloads?.add(1, attributes);
        downloadBytes?.add(bytes, attributes);
      }
    },
    recordDeletion: (file, reason) => {
      const attributes = fileAttributes(file);
      if (attributes) {
        deletions?.add(1, { ...attributes, reason });
        deletionBytes?.add(file.size ?? 0, { ...attributes, reason });
      }
    },
  };
}

export const disabledFileMetrics: FileMetrics = createFileMetrics(undefined);

/**
 * Observes stored files and bytes per tenant and file type from a cached database aggregate. The aggregate runs
 * from a collection at most once per refresh interval; other collections observe the cached totals.
 */
export function registerStoredFileGauges(
  meter: Meter | undefined,
  repository: StoredFileRepository,
  logger: Logger,
  refreshIntervalMs = STORED_FILES_REFRESH_INTERVAL_MS,
  now: () => number = Date.now,
): void {
  if (!meter) {
    return;
  }

  const storedFiles = meter.createObservableGauge('adsp.file.stored.files', {
    description: 'Files not marked for deletion. Shared database total refreshed every 15 minutes, not a per-pod value.',
    unit: '{file}',
  });
  const storedBytes = meter.createObservableGauge('adsp.file.stored.bytes', {
    description: 'Size of files not marked for deletion. Shared database total refreshed every 15 minutes.',
    unit: 'By',
  });

  let totals = new Map<string, StoredFileTotal>();
  let refreshedAt: number | undefined;

  const refresh = async () => {
    try {
      const results = await repository.getStoredTotals();
      // Keep previously seen series at zero so a tenant whose last file is deleted reports 0 rather than going stale.
      const next = new Map<string, StoredFileTotal>();
      totals.forEach((total, key) => next.set(key, { ...total, files: 0, bytes: 0 }));
      results.forEach((total) => next.set(`${total.tenantId}|${total.typeId}`, total));
      totals = next;
    } catch (err) {
      logger.error(`Unable to refresh stored file totals: ${err}`, { context: 'FileMetrics' });
    }
  };

  meter.addBatchObservableCallback(
    async (result) => {
      if (refreshedAt === undefined || now() - refreshedAt >= refreshIntervalMs) {
        refreshedAt = now();
        await refresh();
      }

      totals.forEach(({ tenantId, typeId, files, bytes }) => {
        const attributes = { adsp_tenant_id: toTenantLabel(tenantId), file_type_id: typeId };
        result.observe(storedFiles, files, attributes);
        result.observe(storedBytes, bytes, attributes);
      });
    },
    [storedFiles, storedBytes],
  );
}

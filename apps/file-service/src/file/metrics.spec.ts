import { adspId } from '@abgov/adsp-service-sdk';
import { InvalidOperationError, NotFoundError } from '@core-services/core-common';
import {
  AggregationTemporality,
  InMemoryMetricExporter,
  MeterProvider,
  PeriodicExportingMetricReader,
} from '@opentelemetry/sdk-metrics';
import { createLogger, transports } from 'winston';
import { createFileMetrics, registerStoredFileGauges, StoredFileRepository } from './metrics';
import { FileEntity, FileTypeEntity } from './model';

jest.mock('file-type', () => ({ fileTypeFromBuffer: jest.fn() }));

describe('file metrics', () => {
  const tenantId = adspId`urn:ads:platform:tenant-service:v2:/tenants/test`;
  const logger = createLogger({ transports: [new transports.Console({ silent: true })] });
  const fileType = new FileTypeEntity({
    tenantId,
    id: 'supporting-documents',
    name: 'Supporting documents',
    anonymousRead: false,
    readRoles: [],
    updateRoles: [],
  });
  const file = new FileEntity(null, null, fileType, {
    tenantId,
    id: 'file-1',
    filename: 'test.pdf',
    recordId: null,
    size: 100,
    created: new Date(),
    createdBy: { id: 'tester', name: 'Tester' },
    scanned: true,
    deleted: false,
    infected: false,
  });
  const fileAttributes = { adsp_tenant_id: 'test', file_type_id: 'supporting-documents' };

  let provider: MeterProvider;
  let reader: PeriodicExportingMetricReader;

  beforeEach(() => {
    reader = new PeriodicExportingMetricReader({
      exporter: new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE),
      exportIntervalMillis: 60000,
    });
    provider = new MeterProvider({ readers: [reader] });
  });

  afterEach(async () => {
    await provider.shutdown();
  });

  async function collect(name: string) {
    const { resourceMetrics } = await reader.collect();
    return resourceMetrics.scopeMetrics
      .flatMap(({ metrics }) => metrics)
      .find(({ descriptor }) => descriptor.name === name)?.dataPoints;
  }

  it.each(['upload', 'copy'] as const)('counts a %s and its stored size', async (source) => {
    const metrics = createFileMetrics(provider.getMeter('file-service'));

    metrics.recordUpload(file, source);

    const attributes = { ...fileAttributes, source };
    expect(await collect('adsp.file.uploads')).toEqual([expect.objectContaining({ value: 1, attributes })]);
    expect(await collect('adsp.file.upload.bytes')).toEqual([expect.objectContaining({ value: 100, attributes })]);
  });

  it.each([
    ['client', new InvalidOperationError('Invalid upload.', { statusCode: 413 })],
    ['client', new NotFoundError('File Type', 'missing')],
    ['server', new Error('Storage provider failed to save uploaded file.')],
  ])('counts a %s upload failure', async (reason, err) => {
    const metrics = createFileMetrics(provider.getMeter('file-service'));

    metrics.recordUploadFailure(tenantId, undefined, err);

    expect(await collect('adsp.file.upload.failures')).toEqual([
      expect.objectContaining({ value: 1, attributes: { adsp_tenant_id: 'test', file_type_id: 'unknown', reason } }),
    ]);
  });

  it('does not count an upload failure without a known tenant', async () => {
    const metrics = createFileMetrics(provider.getMeter('file-service'));

    metrics.recordUploadFailure(undefined, 'supporting-documents', new Error('oh no'));

    expect(await collect('adsp.file.upload.failures')).toBeUndefined();
  });

  it('counts a download and the delivered bytes', async () => {
    const metrics = createFileMetrics(provider.getMeter('file-service'));

    metrics.recordDownload(file, 40);

    expect(await collect('adsp.file.downloads')).toEqual([
      expect.objectContaining({ value: 1, attributes: fileAttributes }),
    ]);
    expect(await collect('adsp.file.download.bytes')).toEqual([
      expect.objectContaining({ value: 40, attributes: fileAttributes }),
    ]);
  });

  it('distinguishes explicit and retention deletions', async () => {
    const metrics = createFileMetrics(provider.getMeter('file-service'));

    metrics.recordDeletion(file, 'explicit');
    metrics.recordDeletion(file, 'retention');
    metrics.recordDeletion(file, 'retention');

    expect(await collect('adsp.file.deletions')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ value: 1, attributes: { ...fileAttributes, reason: 'explicit' } }),
        expect.objectContaining({ value: 2, attributes: { ...fileAttributes, reason: 'retention' } }),
      ]),
    );
    expect(await collect('adsp.file.deletion.bytes')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ value: 200, attributes: { ...fileAttributes, reason: 'retention' } }),
      ]),
    );
  });

  it('allows operation with telemetry disabled', () => {
    const metrics = createFileMetrics(undefined);

    expect(() => {
      metrics.recordUpload(file, 'upload');
      metrics.recordUploadFailure(tenantId, 'supporting-documents', new Error('oh no'));
      metrics.recordDownload(file, 100);
      metrics.recordDeletion(file, 'explicit');
    }).not.toThrow();
  });

  describe('stored file gauges', () => {
    const repository: jest.Mocked<StoredFileRepository> = { getStoredTotals: jest.fn() };
    let now: number;

    beforeEach(() => {
      repository.getStoredTotals.mockReset();
      now = 0;
    });

    it('observes the aggregate per tenant and file type', async () => {
      repository.getStoredTotals.mockResolvedValueOnce([
        { tenantId: tenantId.toString(), typeId: 'supporting-documents', files: 3, bytes: 300 },
        { tenantId: 'urn:ads:platform:tenant-service:v2:/tenants/other', typeId: 'generated-pdf', files: 1, bytes: 5 },
      ]);
      registerStoredFileGauges(provider.getMeter('file-service'), repository, logger, 1000, () => now);

      expect(await collect('adsp.file.stored.files')).toEqual([
        expect.objectContaining({ value: 3, attributes: fileAttributes }),
        expect.objectContaining({ value: 1, attributes: { adsp_tenant_id: 'other', file_type_id: 'generated-pdf' } }),
      ]);
      expect(await collect('adsp.file.stored.bytes')).toEqual([
        expect.objectContaining({ value: 300, attributes: fileAttributes }),
        expect.objectContaining({ value: 5, attributes: { adsp_tenant_id: 'other', file_type_id: 'generated-pdf' } }),
      ]);
    });

    it('does not run the aggregate on every collection', async () => {
      repository.getStoredTotals
        .mockResolvedValueOnce([{ tenantId: tenantId.toString(), typeId: 'supporting-documents', files: 3, bytes: 300 }])
        .mockResolvedValueOnce([{ tenantId: tenantId.toString(), typeId: 'supporting-documents', files: 4, bytes: 400 }]);
      registerStoredFileGauges(provider.getMeter('file-service'), repository, logger, 1000, () => now);
      await collect('adsp.file.stored.files');

      now = 999;
      const cached = await collect('adsp.file.stored.files');
      now = 1000;
      const refreshed = await collect('adsp.file.stored.files');

      expect(repository.getStoredTotals).toHaveBeenCalledTimes(2);
      expect(cached).toEqual([expect.objectContaining({ value: 3 })]);
      expect(refreshed).toEqual([expect.objectContaining({ value: 4 })]);
    });

    it('reports zero for a tenant and file type with no remaining files', async () => {
      repository.getStoredTotals
        .mockResolvedValueOnce([{ tenantId: tenantId.toString(), typeId: 'supporting-documents', files: 3, bytes: 300 }])
        .mockResolvedValueOnce([]);
      registerStoredFileGauges(provider.getMeter('file-service'), repository, logger, 1000, () => now);
      await collect('adsp.file.stored.files');

      now = 1000;

      expect(await collect('adsp.file.stored.bytes')).toEqual([
        expect.objectContaining({ value: 0, attributes: fileAttributes }),
      ]);
    });

    it('keeps the last totals when the aggregate fails', async () => {
      const error = jest.spyOn(logger, 'error');
      repository.getStoredTotals
        .mockResolvedValueOnce([{ tenantId: tenantId.toString(), typeId: 'supporting-documents', files: 3, bytes: 300 }])
        .mockRejectedValueOnce(new Error('Database unavailable'));
      registerStoredFileGauges(provider.getMeter('file-service'), repository, logger, 1000, () => now);
      await collect('adsp.file.stored.files');

      now = 1000;

      expect(await collect('adsp.file.stored.files')).toEqual([expect.objectContaining({ value: 3 })]);
      expect(error).toHaveBeenCalled();
    });

    it('does nothing with telemetry disabled', () => {
      registerStoredFileGauges(undefined, repository, logger);

      expect(repository.getStoredTotals).not.toHaveBeenCalled();
    });
  });
});

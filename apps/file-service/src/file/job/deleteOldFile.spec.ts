import * as timekeeper from 'timekeeper';
import { adspId, ConfigurationService } from '@abgov/adsp-service-sdk';
import { Logger } from 'winston';
import { Mock } from 'moq.ts';
import { FileRepository } from '../repository';

import { getBeforeLastAccessed } from './deleteOldFiles';
import { createDeleteOldFilesJob } from './deleteOldFiles';
import { FileEntity } from '../model';
import { FileDeletedAuditAction, FileServiceJobAuditActor } from '../audit';
import { Results } from '@core-services/core-common';

jest.mock('file-type', () => ({ fileTypeFromBuffer: jest.fn() }));

describe('Delete old files', () => {
  it('can return correct before last accessed date', () => {
    timekeeper.freeze(new Date('2023-07-01T00:00:00.000Z'));

    const Day30Before1 = getBeforeLastAccessed(30);
    expect(Day30Before1).toBe('2023-06-01T00:00:00.000Z');
    timekeeper.reset();

    timekeeper.freeze(new Date('2023-07-01T18:00:00.000Z'));
    const Day30Before2 = getBeforeLastAccessed(30);
    // Test whether we can set the time to last middle night.
    expect(Day30Before2).toBe('2023-06-01T00:00:00.000Z');

    // Test retention period with float format. This is only for test purpose. Not expect to have non integer retention period
    const Day40Before = getBeforeLastAccessed(40.5);
    expect(Day40Before).toBe('2023-05-22T00:00:00.000Z');
    timekeeper.reset();
  });

  const configurationServiceMockZero = {
    getConfiguration: jest.fn(),
    getServiceConfiguration: jest.fn(),
    getServiceConfigurationRevision: jest.fn(),
  };

  const configurationService = {
    getConfiguration: jest.fn(() => Promise.resolve({})),
    getServiceConfiguration: jest.fn(),
    getServiceConfigurationRevision: jest.fn(),
  };

  const tokenProviderMock = {
    getAccessToken: jest.fn(),
  };

  const tenantId = adspId`urn:ads:platform:file-service:v2:/tenants/test`;

  const tenantServiceMock = {
    getTenants: jest.fn(() => Promise.resolve([{ id: tenantId, name: 'test-mock', realm: 'test' }])),
    getTenant: jest.fn((id) => Promise.resolve({ id, name: 'Test', realm: 'test' })),
    getTenantByName: jest.fn(),
    getTenantByRealm: jest.fn(),
  };

  const auditServiceMock = { record: jest.fn(), query: jest.fn(), flush: jest.fn(), droppedEventCount: 0 };
  const eventServiceMock = {
    send: jest.fn(),
  };

  let repositoryMock: Mock<FileRepository> = null;

  const entity = new FileEntity(null, null, null, {
    tenantId,
    id: 'file-1',
    filename: 'test.txt',
    recordId: 'my-record-1',
    size: 100,
    created: new Date(),
    createdBy: {
      id: 'user-1',
      name: 'testy',
    },
    scanned: false,
    deleted: false,
    infected: false,
  });

  const fileServiceMock = {
    find: jest.fn(async (tenantIdFound): Promise<Results<FileEntity>> => {
      if (tenantId === tenantIdFound) {
        return { results: [entity], page: { after: 'abc-123', size: 10 } };
      } else {
        return {
          results: [entity],
          page: { after: 'abc-123', size: null },
        };
      }
    }),
    get: jest.fn(),
    save: jest.fn(),
    delete: jest.fn(),
  };

  const logger = {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  } as unknown as Logger;

  beforeEach(() => {
    repositoryMock = new Mock<FileRepository>();
  });

  it('can create a delete old files job', () => {
    const deleteJob = createDeleteOldFilesJob({
      apiId: adspId`urn:ads:platform:file-service`,
      serviceId: adspId`urn:ads:platform:file-service`,
      logger,
      fileRepository: repositoryMock.object(),
      configurationService: configurationServiceMockZero,
      tenantService: tenantServiceMock,
      tokenProvider: tokenProviderMock,
      eventService: eventServiceMock,
      auditService: auditServiceMock,
    });

    expect(deleteJob).toBeTruthy();
  });
  it('can be executed', async () => {
    jest.spyOn(entity, 'markForDeletion').mockResolvedValue(
      new FileEntity(null, null, null, {
        tenantId,
        id: 'file-1',
        filename: 'test.txt',
        recordId: 'my-record-1',
        size: 100,
        created: new Date(),
        createdBy: {
          id: 'user-1',
          name: 'testy',
        },
        scanned: false,
        deleted: false,
        infected: false,
      }),
    );

    const deleteJob = createDeleteOldFilesJob({
      apiId: adspId`urn:ads:platform:file-service`,
      serviceId: adspId`urn:ads:platform:file-service`,
      logger,
      fileRepository: fileServiceMock,
      configurationService: configurationService as unknown as ConfigurationService,
      tenantService: tenantServiceMock,
      tokenProvider: tokenProviderMock,
      eventService: eventServiceMock,
      auditService: auditServiceMock,
    });

    configurationService.getConfiguration.mockResolvedValueOnce({
      a: { rules: { retention: { active: true, deleteInDays: 12 } } },
    });

    await deleteJob();

    expect(deleteJob).toBeTruthy();
  });
  it('can be executed but ', async () => {
    jest.spyOn(entity, 'markForDeletion').mockResolvedValue(
      new FileEntity(null, null, null, {
        tenantId,
        id: 'file-1',
        filename: 'test.txt',
        recordId: 'my-record-1',
        size: 100,
        created: new Date(),
        createdBy: {
          id: 'user-1',
          name: 'testy',
        },
        scanned: false,
        deleted: false,
        infected: false,
      }),
    );

    const deleteJob = createDeleteOldFilesJob({
      apiId: adspId`urn:ads:platform:file-service`,
      serviceId: adspId`urn:ads:platform:file-service`,
      logger,
      fileRepository: fileServiceMock,
      configurationService: configurationService as unknown as ConfigurationService,
      tenantService: tenantServiceMock,
      tokenProvider: tokenProviderMock,
      eventService: eventServiceMock,
      auditService: auditServiceMock,
    });

    configurationService.getConfiguration.mockResolvedValueOnce({
      a: { rules: { retention: null } },
    });

    await deleteJob();

    expect(deleteJob).toBeTruthy();
  });
  it('can be executed but markfordeletion throws an error ', async () => {
    jest.spyOn(entity, 'markForDeletion').mockRejectedValue(new Error('Mocked error'));

    const deleteJob = createDeleteOldFilesJob({
      apiId: adspId`urn:ads:platform:file-service`,
      serviceId: adspId`urn:ads:platform:file-service`,
      logger,
      fileRepository: fileServiceMock,
      configurationService: configurationService as unknown as ConfigurationService,
      tenantService: tenantServiceMock,
      tokenProvider: tokenProviderMock,
      eventService: eventServiceMock,
      auditService: auditServiceMock,
    });

    configurationService.getConfiguration.mockResolvedValueOnce({
      a: { rules: { retention: null } },
    });

    await deleteJob();

    expect(entity.markForDeletion).toHaveBeenCalled();
  });

  it('records file deleted by the job for retention', async () => {
    auditServiceMock.record.mockReset();
    const marked = new FileEntity(null, null, null, {
      tenantId,
      id: 'file-1',
      filename: 'test.txt',
      recordId: 'my-record-1',
      size: 100,
      created: new Date(),
      createdBy: { id: 'user-1', name: 'testy' },
      scanned: true,
      deleted: true,
      infected: false,
    });
    jest.spyOn(entity, 'markForDeletion').mockResolvedValue(marked);

    const deleteJob = createDeleteOldFilesJob({
      apiId: adspId`urn:ads:platform:file-service`,
      serviceId: adspId`urn:ads:platform:file-service`,
      logger,
      fileRepository: fileServiceMock,
      configurationService: configurationService as unknown as ConfigurationService,
      tenantService: tenantServiceMock,
      tokenProvider: tokenProviderMock,
      eventService: eventServiceMock,
      auditService: auditServiceMock,
    });

    configurationService.getConfiguration.mockResolvedValueOnce({
      a: { id: 'a', rules: { retention: { active: true, deleteInDays: 12 } } },
    });

    await deleteJob();

    expect(auditServiceMock.record).toHaveBeenCalledWith(
      FileDeletedAuditAction,
      expect.objectContaining({
        tenantId,
        actor: FileServiceJobAuditActor,
        resource: { type: 'file', id: 'file-1', name: 'test.txt' },
        metadata: expect.objectContaining({ reason: 'retention', retentionDays: 12 }),
      }),
    );
  });

  it.each([
    [true, [['retention']]],
    [false, []],
  ])('counts a retention deletion only when the file is marked deleted (%s)', async (deleted, reasons) => {
    const metrics = {
      recordUpload: jest.fn(),
      recordUploadFailure: jest.fn(),
      recordDownload: jest.fn(),
      recordDeletion: jest.fn(),
    };
    const marked = new FileEntity(null, null, null, {
      tenantId,
      id: 'file-1',
      filename: 'test.txt',
      recordId: 'my-record-1',
      size: 100,
      created: new Date(),
      createdBy: { id: 'user-1', name: 'testy' },
      scanned: true,
      deleted,
      infected: false,
    });
    jest.spyOn(entity, 'markForDeletion').mockResolvedValue(marked);

    const deleteJob = createDeleteOldFilesJob({
      apiId: adspId`urn:ads:platform:file-service`,
      serviceId: adspId`urn:ads:platform:file-service`,
      logger,
      fileRepository: fileServiceMock,
      configurationService: configurationService as unknown as ConfigurationService,
      tenantService: tenantServiceMock,
      tokenProvider: tokenProviderMock,
      eventService: eventServiceMock,
      auditService: auditServiceMock,
      metrics,
    });

    configurationService.getConfiguration.mockResolvedValueOnce({
      a: { id: 'a', rules: { retention: { active: true, deleteInDays: 12 } } },
    });

    await deleteJob();

    expect(metrics.recordDeletion.mock.calls.map(([, reason]) => [reason])).toEqual(reasons);
  });
});

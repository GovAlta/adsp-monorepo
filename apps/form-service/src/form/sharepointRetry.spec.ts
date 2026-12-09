import { adspId } from '@abgov/adsp-service-sdk';
import { Logger } from 'winston';
import { SharePointPushFailedAuditAction, SharePointPushRetriedAuditAction } from './audit';
import { SHAREPOINT_PUSH_FAILED, SHAREPOINT_PUSH_RETRIED } from './events';
import { FormEntity, FormSubmissionEntity } from './model';
import { SharePointPush, SharePointPushResult } from './sharepoint';
import { parseRetryDelays, SharePointPushRetryService } from './sharepointRetry';

describe('SharePointPushRetryService', () => {
  const apiId = adspId`urn:ads:platform:form-service:v1`;
  const tenantId = adspId`urn:ads:platform:tenant-service:v2:/tenants/test`;
  const now = new Date('2026-11-19T12:00:00Z');
  const delays = [60, 300];
  const pdfUrn = 'urn:ads:platform:file-service:v1:/files/pdf-1';

  const logger = { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() } as unknown as Logger;
  const client = { push: jest.fn(), pushSubmissionPdf: jest.fn() };
  const repository = { create: jest.fn(), claimDue: jest.fn(), reschedule: jest.fn(), delete: jest.fn() };
  const formRepository = { get: jest.fn(), find: jest.fn(), save: jest.fn(), delete: jest.fn() };
  const submissionRepository = { get: jest.fn(), find: jest.fn(), save: jest.fn(), delete: jest.fn() };
  const eventService = { send: jest.fn() };
  const auditService = { record: jest.fn(), query: jest.fn(), flush: jest.fn(), droppedEventCount: 0 };

  const sent = (name: string) => eventService.send.mock.calls.map(([event]) => event).filter((e) => e.name === name);
  const recorded = (action: { name: string }) =>
    auditService.record.mock.calls.filter(([recordedAction]) => recordedAction.name === action.name).map(([, d]) => d);

  const aForm = (destination: string | null = 'hr-intake') =>
    ({
      id: 'form-1',
      tenantId,
      submitted: now,
      definition: { sharepointConfigurationId: destination },
    }) as unknown as FormEntity;
  const aSubmission = () => ({ id: 'submission-1' }) as unknown as FormSubmissionEntity;
  const aPush = (props: Partial<SharePointPush> = {}): SharePointPush => ({
    id: 'push-1',
    tenantId,
    formId: 'form-1',
    submissionId: 'submission-1',
    attempts: 2,
    nextAttemptAt: now,
    ...props,
  });

  const failure = (errorCode: string, retryable: boolean): SharePointPushResult => ({
    success: false,
    errorCode,
    retryable,
  });

  let service: SharePointPushRetryService;

  beforeEach(() => {
    jest.resetAllMocks();
    jest.useFakeTimers().setSystemTime(now);
    repository.create.mockResolvedValue(undefined);
    repository.claimDue.mockResolvedValue(null);
    client.push.mockResolvedValue({ success: true });
    client.pushSubmissionPdf.mockResolvedValue({ success: true });
    auditService.record.mockResolvedValue({ status: 'recorded', eventId: 'event-1' });
    service = new SharePointPushRetryService({
      apiId,
      logger,
      client,
      repository,
      formRepository,
      submissionRepository,
      eventService,
      auditService,
      retryDelaysSeconds: delays,
    });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('push', () => {
    it('stores the push before the first attempt and removes it when the attempt succeeds', async () => {
      const result = await service.push(aForm(), aSubmission());

      expect(result).toEqual({ success: true });
      expect(repository.create).toHaveBeenCalledWith(
        expect.objectContaining({ tenantId, formId: 'form-1', submissionId: 'submission-1', attempts: 1 }),
      );
      expect(repository.create.mock.invocationCallOrder[0]).toBeLessThan(client.push.mock.invocationCallOrder[0]);
      expect(repository.delete).toHaveBeenCalledTimes(1);
      expect(eventService.send).not.toHaveBeenCalled();
    });

    it('does not store form data', async () => {
      await service.push(aForm(), aSubmission());

      expect(Object.keys(repository.create.mock.calls[0][0]).sort()).toEqual(
        [
          'attempts',
          'destinationId',
          'formId',
          'id',
          'nextAttemptAt',
          'submissionId',
          'submissionPdfFileId',
          'submittedAt',
          'tenantId',
        ].sort(),
      );
    });

    it('schedules the first retry after the first delay when a failure may pass', async () => {
      client.push.mockResolvedValue(failure('graph:serviceNotAvailable', true));

      const result = await service.push(aForm(), aSubmission());

      expect(result).toEqual(failure('graph:serviceNotAvailable', true));
      expect(logger.error).not.toHaveBeenCalled();
      expect(repository.reschedule).toHaveBeenCalledWith(
        expect.any(String),
        new Date(now.getTime() + 60 * 1000),
        'graph:serviceNotAvailable',
      );
      expect(repository.delete).not.toHaveBeenCalled();
      expect(eventService.send).not.toHaveBeenCalled();
    });

    it('gives up at once, with the event, when the failure cannot be fixed by retrying', async () => {
      client.push.mockResolvedValue(failure('credential-not-set', false));

      await service.push(aForm(), aSubmission());

      expect(repository.reschedule).not.toHaveBeenCalled();
      expect(repository.delete).toHaveBeenCalledTimes(1);
      expect(eventService.send).toHaveBeenCalledTimes(1);
      expect(eventService.send).toHaveBeenCalledWith(
        expect.objectContaining({
          name: SHAREPOINT_PUSH_FAILED,
          tenantId,
          payload: {
            formId: 'form-1',
            submissionId: 'submission-1',
            destinationId: 'hr-intake',
            part: 'submission',
            errorCode: 'credential-not-set',
            attempts: 1,
          },
        }),
      );
      expect(logger.error).toHaveBeenCalledTimes(1);
      expect(logger.warn).not.toHaveBeenCalled();
    });

    it('records the final failure in the audit log, with IDs and the error code only', async () => {
      client.push.mockResolvedValue(failure('credential-not-set', false));

      await service.push(aForm(), aSubmission());

      expect(auditService.record).toHaveBeenCalledTimes(1);
      expect(auditService.record).toHaveBeenCalledWith(SharePointPushFailedAuditAction, {
        tenantId,
        status: 'failure',
        actor: expect.objectContaining({ id: 'form-service-job', type: 'system' }),
        resource: { type: 'form', id: 'form-1' },
        correlationId: 'form-1',
        metadata: {
          part: 'submission',
          destinationId: 'hr-intake',
          submissionId: 'submission-1',
          errorCode: 'credential-not-set',
          attempts: 1,
        },
      });
    });

    it('records no retry for the first attempt, whether it succeeds or is rescheduled', async () => {
      await service.push(aForm(), aSubmission());
      client.push.mockResolvedValue(failure('network', true));
      await service.push(aForm(), aSubmission());

      expect(auditService.record).not.toHaveBeenCalled();
      expect(eventService.send).not.toHaveBeenCalled();
    });

    it('stores the PDF file ID with a PDF push and passes it on', async () => {
      await service.push(aForm(), aSubmission(), pdfUrn);

      expect(repository.create).toHaveBeenCalledWith(expect.objectContaining({ submissionPdfFileId: pdfUrn }));
      expect(client.push).toHaveBeenCalledWith(aForm(), aSubmission(), pdfUrn);
    });

    it('stores the destination and the submission time, so a PDF retry does not need the form', async () => {
      await service.push(aForm(), aSubmission(), pdfUrn);

      expect(repository.create).toHaveBeenCalledWith(
        expect.objectContaining({ destinationId: 'hr-intake', submittedAt: now }),
      );
    });

    it('sends the event for the submission PDF when a PDF push gives up', async () => {
      client.push.mockResolvedValue(failure('file:access-denied', false));

      await service.push(aForm(), aSubmission(), pdfUrn);

      expect(eventService.send).toHaveBeenCalledWith(
        expect.objectContaining({ payload: expect.objectContaining({ part: 'submission-pdf' }) }),
      );
    });

    it('sends a null submission ID for a form without a submission', async () => {
      client.push.mockResolvedValue(failure('credential-not-set', false));

      await service.push(aForm());

      expect(eventService.send).toHaveBeenCalledWith(
        expect.objectContaining({ payload: expect.objectContaining({ submissionId: null }) }),
      );
    });

    it('still attempts the push once when it cannot be stored, and does not throw', async () => {
      repository.create.mockRejectedValue(new Error('db down'));
      client.push.mockResolvedValue(failure('network', true));

      await expect(service.push(aForm(), aSubmission())).resolves.toEqual(failure('network', true));

      expect(client.push).toHaveBeenCalledTimes(1);
      expect(repository.reschedule).not.toHaveBeenCalled();
      expect(logger.error).toHaveBeenCalledTimes(1);
      expect(logger.warn).not.toHaveBeenCalled();
    });

    it('does not throw when recording the outcome fails', async () => {
      repository.delete.mockRejectedValue(new Error('db down'));

      await expect(service.push(aForm(), aSubmission())).resolves.toEqual({ success: true });
      expect(logger.error).toHaveBeenCalled();
    });
  });

  describe('retryDue', () => {
    beforeEach(() => {
      formRepository.get.mockResolvedValue(aForm());
      submissionRepository.get.mockResolvedValue(aSubmission());
    });

    it('does nothing when no push is due', async () => {
      expect(await service.retryDue()).toBe(0);
      expect(client.push).not.toHaveBeenCalled();
    });

    it('reads the form and submission again and removes the push when the retry succeeds', async () => {
      repository.claimDue.mockResolvedValueOnce(aPush());

      expect(await service.retryDue()).toBe(1);

      expect(formRepository.get).toHaveBeenCalledWith(tenantId, 'form-1');
      expect(submissionRepository.get).toHaveBeenCalledWith(tenantId, 'submission-1', 'form-1');
      expect(client.push).toHaveBeenCalledWith(aForm(), aSubmission(), undefined);
      expect(repository.delete).toHaveBeenCalledWith('push-1');
      expect(sent(SHAREPOINT_PUSH_FAILED)).toEqual([]);
    });

    it('records a retry that succeeds in the audit log and the event log', async () => {
      repository.claimDue.mockResolvedValueOnce(aPush({ attempts: 2, destinationId: 'hr-intake' }));

      await service.retryDue();

      const details = {
        part: 'submission',
        destinationId: 'hr-intake',
        submissionId: 'submission-1',
        attempt: 2,
        outcome: 'succeeded',
      };
      expect(recorded(SharePointPushRetriedAuditAction)).toEqual([
        {
          tenantId,
          status: 'success',
          actor: expect.objectContaining({ id: 'form-service-job', type: 'system' }),
          resource: { type: 'form', id: 'form-1' },
          correlationId: 'form-1',
          metadata: details,
        },
      ]);
      expect(sent(SHAREPOINT_PUSH_RETRIED)).toEqual([
        expect.objectContaining({ tenantId, payload: { formId: 'form-1', ...details } }),
      ]);
    });

    it('schedules the next retry with the delay for the attempt', async () => {
      repository.claimDue.mockResolvedValueOnce(aPush({ attempts: 2 }));
      client.push.mockResolvedValue(failure('network', true));

      await service.retryDue();

      expect(repository.reschedule).toHaveBeenCalledWith('push-1', new Date(now.getTime() + 300 * 1000), 'network');
      expect(sent(SHAREPOINT_PUSH_FAILED)).toEqual([]);
    });

    it('records a retry that fails with its error code and the next attempt time', async () => {
      repository.claimDue.mockResolvedValueOnce(aPush({ attempts: 2 }));
      client.push.mockResolvedValue(failure('network', true));

      await service.retryDue();

      const details = expect.objectContaining({
        attempt: 2,
        outcome: 'failed',
        errorCode: 'network',
        nextAttemptAt: new Date(now.getTime() + 300 * 1000),
      });
      expect(recorded(SharePointPushRetriedAuditAction)).toEqual([
        expect.objectContaining({ status: 'failure', metadata: details }),
      ]);
      expect(sent(SHAREPOINT_PUSH_RETRIED)).toEqual([expect.objectContaining({ payload: details })]);
    });

    it('sends the failed event once, with the attempt count, when the last attempt fails', async () => {
      repository.claimDue.mockResolvedValueOnce(aPush({ attempts: 3 }));
      client.push.mockResolvedValue(failure('entra:AADSTS7000222', true));

      await service.retryDue();

      expect(repository.reschedule).not.toHaveBeenCalled();
      expect(repository.delete).toHaveBeenCalledWith('push-1');
      expect(sent(SHAREPOINT_PUSH_FAILED)).toEqual([
        expect.objectContaining({
          payload: expect.objectContaining({ errorCode: 'entra:AADSTS7000222', attempts: 3 }),
        }),
      ]);
      expect(logger.error).toHaveBeenCalledTimes(1);
      expect(logger.warn).not.toHaveBeenCalled();
    });

    it('records a retry that gives up, and the final failure', async () => {
      repository.claimDue.mockResolvedValueOnce(aPush({ attempts: 3 }));
      client.push.mockResolvedValue(failure('entra:AADSTS7000222', true));

      await service.retryDue();

      expect(recorded(SharePointPushRetriedAuditAction)).toEqual([
        expect.objectContaining({
          metadata: expect.objectContaining({ attempt: 3, outcome: 'gave-up', errorCode: 'entra:AADSTS7000222' }),
        }),
      ]);
      expect(recorded(SharePointPushFailedAuditAction)).toEqual([
        expect.objectContaining({
          metadata: expect.objectContaining({ errorCode: 'entra:AADSTS7000222', attempts: 3 }),
        }),
      ]);
      expect(sent(SHAREPOINT_PUSH_RETRIED)).toEqual([
        expect.objectContaining({ payload: expect.objectContaining({ outcome: 'gave-up' }) }),
      ]);
    });

    it('stops retrying and sends the failed event when a retry fails in a way that cannot pass', async () => {
      repository.claimDue.mockResolvedValueOnce(aPush({ attempts: 2 }));
      client.push.mockResolvedValue(failure('destination-disabled', false));

      await service.retryDue();

      expect(repository.reschedule).not.toHaveBeenCalled();
      expect(sent(SHAREPOINT_PUSH_FAILED)).toHaveLength(1);
    });

    it('gives up without another push when earlier attempts used up all the attempts', async () => {
      repository.claimDue.mockResolvedValueOnce(aPush({ attempts: 4, lastErrorCode: 'network' }));

      await service.retryDue();

      expect(client.push).not.toHaveBeenCalled();
      expect(sent(SHAREPOINT_PUSH_FAILED)).toEqual([
        expect.objectContaining({ payload: expect.objectContaining({ errorCode: 'network', attempts: 4 }) }),
      ]);
      expect(sent(SHAREPOINT_PUSH_RETRIED)).toEqual([
        expect.objectContaining({ payload: expect.objectContaining({ attempt: 4, outcome: 'gave-up' }) }),
      ]);
    });

    it.each([
      ['the form no longer exists', () => formRepository.get.mockResolvedValue(null), 'form-deleted'],
      [
        'the form no longer has a destination',
        () => formRepository.get.mockResolvedValue(aForm(null)),
        'destination-removed',
      ],
      ['its submission no longer exists', () => submissionRepository.get.mockResolvedValue(null), 'submission-deleted'],
    ])('drops the push, and records why, when %s', async (_, arrange, reason) => {
      repository.claimDue.mockResolvedValueOnce(aPush({ destinationId: 'hr-intake' }));
      arrange();

      await service.retryDue();

      expect(client.push).not.toHaveBeenCalled();
      expect(repository.delete).toHaveBeenCalledWith('push-1');
      expect(sent(SHAREPOINT_PUSH_FAILED)).toEqual([]);
      const details = expect.objectContaining({ destinationId: 'hr-intake', attempt: 2, outcome: 'dropped', reason });
      expect(recorded(SharePointPushRetriedAuditAction)).toEqual([
        expect.objectContaining({ status: 'failure', metadata: details }),
      ]);
      expect(sent(SHAREPOINT_PUSH_RETRIED)).toEqual([expect.objectContaining({ payload: details })]);
    });

    it('records a null destination for a dropped push stored before its destination was kept', async () => {
      repository.claimDue.mockResolvedValueOnce(aPush());
      formRepository.get.mockResolvedValue(null);

      await service.retryDue();

      expect(sent(SHAREPOINT_PUSH_RETRIED)).toEqual([
        expect.objectContaining({ payload: expect.objectContaining({ destinationId: null }) }),
      ]);
    });

    it('still settles the push when the audit service is unavailable', async () => {
      repository.claimDue.mockResolvedValueOnce(aPush({ attempts: 3 }));
      client.push.mockResolvedValue(failure('network', true));
      auditService.record.mockRejectedValue(new Error('audit down'));

      await expect(service.retryDue()).resolves.toBe(1);
      await Promise.resolve();

      expect(repository.delete).toHaveBeenCalledWith('push-1');
      expect(sent(SHAREPOINT_PUSH_FAILED)).toHaveLength(1);
      expect(sent(SHAREPOINT_PUSH_RETRIED)).toHaveLength(1);
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('sharepoint.push-'), expect.anything());
    });

    it('retries a push without a submission', async () => {
      repository.claimDue.mockResolvedValueOnce(aPush({ submissionId: undefined }));

      await service.retryDue();

      expect(submissionRepository.get).not.toHaveBeenCalled();
      expect(client.push).toHaveBeenCalledWith(aForm(), undefined, undefined);
    });

    it('retries a PDF push with the stored PDF file ID', async () => {
      repository.claimDue.mockResolvedValueOnce(aPush({ submissionPdfFileId: pdfUrn }));

      await service.retryDue();

      expect(client.push).toHaveBeenCalledWith(aForm(), aSubmission(), pdfUrn);
    });

    describe('a PDF push stored with its destination', () => {
      const aPdfPush = (props: Partial<SharePointPush> = {}) =>
        aPush({ submissionPdfFileId: pdfUrn, destinationId: 'hr-intake', submittedAt: now, ...props });

      it('still adds the link after the form is deleted, from what was stored', async () => {
        repository.claimDue.mockResolvedValueOnce(aPdfPush());
        formRepository.get.mockResolvedValue(null);
        submissionRepository.get.mockResolvedValue(null);

        await service.retryDue();

        expect(client.pushSubmissionPdf).toHaveBeenCalledWith({
          tenantId,
          destinationId: 'hr-intake',
          formId: 'form-1',
          submissionId: 'submission-1',
          submittedAt: now,
          fileId: pdfUrn,
        });
        expect(client.push).not.toHaveBeenCalled();
        expect(repository.delete).toHaveBeenCalledWith('push-1');
        expect(sent(SHAREPOINT_PUSH_FAILED)).toEqual([]);
        expect(sent(SHAREPOINT_PUSH_RETRIED)).toEqual([
          expect.objectContaining({
            payload: expect.objectContaining({
              part: 'submission-pdf',
              destinationId: 'hr-intake',
              outcome: 'succeeded',
            }),
          }),
        ]);
      });

      it('sends the event for the stored destination when the retry gives up', async () => {
        repository.claimDue.mockResolvedValueOnce(aPdfPush({ attempts: 3 }));
        client.pushSubmissionPdf.mockResolvedValue(failure('file:not-found', false));

        await service.retryDue();

        expect(eventService.send).toHaveBeenCalledWith(
          expect.objectContaining({
            payload: expect.objectContaining({ destinationId: 'hr-intake', part: 'submission-pdf', attempts: 3 }),
          }),
        );
      });
    });

    it('keeps the push for a later run when the retry cannot be processed', async () => {
      repository.claimDue.mockResolvedValueOnce(aPush());
      formRepository.get.mockRejectedValue(new Error('db down'));

      await expect(service.retryDue()).resolves.toBe(1);

      expect(repository.delete).not.toHaveBeenCalled();
      expect(logger.error).toHaveBeenCalled();
    });

    it('works through the due pushes, up to a limit per run', async () => {
      repository.claimDue.mockResolvedValue(aPush());

      expect(await service.retryDue()).toBe(20);
    });
  });

  describe('parseRetryDelays', () => {
    it('reads a list of seconds', () => {
      expect(parseRetryDelays('60, 300,1800')).toEqual([60, 300, 1800]);
    });

    it.each(['', 'soon', '60,,300', '60,-5', '0'])('rejects %p', (value) => {
      expect(() => parseRetryDelays(value)).toThrow('comma separated list of seconds');
    });
  });
});

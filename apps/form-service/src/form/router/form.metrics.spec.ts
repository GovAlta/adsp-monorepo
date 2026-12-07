import { adspId, Channel, User } from '@abgov/adsp-service-sdk';
import { ValidationService } from '@core-services/core-common';
import { Request, Response } from 'express';
import { Logger } from 'winston';
import { FormMetrics } from '../metrics';
import { FormDefinitionEntity, FormEntity } from '../model';
import { FormServiceRoles } from '../roles';
import { FormStatus } from '../types';
import { createForm, deleteForm, formOperation } from './form';
import { ARCHIVE_FORM_OPERATION, SUBMIT_FORM_OPERATION } from './types';

describe('form router metrics', () => {
  const apiId = adspId`urn:ads:platform:form-service:v1`;
  const tenantId = adspId`urn:ads:platform:tenant-service:v2:/tenants/test`;
  const logger = { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() } as unknown as Logger;

  const validationService = { validate: jest.fn(), setSchema: jest.fn() } as jest.Mocked<ValidationService>;
  const calendarService = { getScheduledIntake: jest.fn(), updateScheduleIntake: jest.fn() };

  const definition = new FormDefinitionEntity(validationService, calendarService, tenantId, {
    id: 'anonymous-form',
    name: 'Anonymous form',
    description: '',
    formDraftUrlTemplate: 'https://my-form/{{ id }}',
    anonymousApply: true,
    applicantRoles: [],
    assessorRoles: [],
    clerkRoles: [],
    submissionRecords: false,
    submissionPdfTemplate: '',
    supportTopic: false,
    dataSchema: {},
    dispositionStates: [],
    queueTaskToProcess: { queueName: '', queueNameSpace: '' },
  });

  const subscriber = {
    id: 'subscriber',
    urn: adspId`urn:ads:platform:notification-service:v1:/subscribers/subscriber`,
    userId: 'jane',
    addressAs: 'Jane Doe',
    channels: [{ channel: Channel.email, address: 'jane.doe@test.co' }],
  };

  const intakeApp = {
    tenantId,
    id: 'intake-sa',
    name: 'service-account-intake-app',
    roles: [FormServiceRoles.IntakeApp],
    isCore: false,
  } as User;
  const admin = { tenantId, id: 'admin', name: 'Admin', roles: [FormServiceRoles.Admin], isCore: false } as User;

  const repository = {
    find: jest.fn(),
    get: jest.fn(),
    save: jest.fn((entity) => Promise.resolve(entity)),
    delete: jest.fn(() => Promise.resolve(true)),
  };
  const submissionRepository = { find: jest.fn(), get: jest.fn(), save: jest.fn(), delete: jest.fn() };
  const directory = { getServiceUrl: jest.fn(), getResourceUrl: jest.fn() };
  const tokenProvider = { getAccessToken: jest.fn() };
  const eventService = { send: jest.fn() };
  const commentService = { createSupportTopic: jest.fn(), getComment: jest.fn() };
  const notificationService = {
    getSubscriber: jest.fn(),
    subscribe: jest.fn(),
    unsubscribe: jest.fn(),
    sendCode: jest.fn(),
    verifyCode: jest.fn(),
    subscribeToAccessRequest: jest.fn(),
    hasSubscribers: jest.fn(),
  };
  const fileService = { delete: jest.fn() };
  const queueTaskService = { createTask: jest.fn() };
  const pdfService = { generateFormPdf: jest.fn() };
  const auditService = {
    record: jest.fn().mockResolvedValue({ status: 'recorded', eventId: 'event' }),
    query: jest.fn(),
    flush: jest.fn(),
    droppedEventCount: 0,
  };
  const metrics: jest.Mocked<FormMetrics> = {
    recordFormCreated: jest.fn(),
    recordSubmission: jest.fn(),
    recordDraftDeleted: jest.fn(),
  };

  const createHandler = createForm(
    apiId,
    logger,
    repository,
    submissionRepository,
    directory,
    tokenProvider,
    eventService,
    commentService,
    notificationService,
    fileService,
    queueTaskService,
    pdfService,
    auditService,
    undefined,
    metrics,
  );
  const operationHandler = formOperation(
    apiId,
    logger,
    directory,
    tokenProvider,
    eventService,
    notificationService,
    queueTaskService,
    submissionRepository,
    pdfService,
    auditService,
    undefined,
    metrics,
  );
  const deleteHandler = deleteForm(
    apiId,
    logger,
    eventService,
    fileService,
    notificationService,
    auditService,
    metrics,
  );

  const createRes = () => ({ send: jest.fn() }) as unknown as Response;

  const aForm = (props: Partial<FormEntity> = {}) =>
    new FormEntity(repository, tenantId, definition, subscriber, {
      id: 'form-1',
      formDraftUrl: 'https://my-form/form-1',
      anonymousApplicant: true,
      created: new Date(),
      createdBy: { id: intakeApp.id, name: intakeApp.name },
      locked: null,
      submitted: null,
      lastAccessed: new Date(),
      status: FormStatus.Draft,
      data: {},
      files: {},
      dryRun: false,
      ...props,
    });

  const createRequest = (body: Record<string, unknown>) =>
    ({
      user: intakeApp,
      tenant: { id: tenantId },
      body: {
        definitionId: definition.id,
        applicant: { addressAs: 'Jane Doe', channels: [{ channel: Channel.email, address: 'jane.doe@test.co' }] },
        ...body,
      },
      getServiceConfiguration: jest.fn().mockResolvedValue([definition]),
    }) as unknown as Request;

  beforeEach(() => {
    jest.clearAllMocks();
    validationService.validate.mockReset();
    notificationService.subscribe.mockResolvedValue(subscriber);
  });

  describe('createForm', () => {
    it('records a created draft once, labelled from the anonymous applicant flag', async () => {
      const next = jest.fn();

      await createHandler(createRequest({}), createRes(), next);

      expect(next).not.toHaveBeenCalled();
      expect(metrics.recordFormCreated).toHaveBeenCalledTimes(1);
      expect(metrics.recordFormCreated).toHaveBeenCalledWith(
        expect.objectContaining({ tenantId, anonymousApplicant: true, definition }),
        false,
      );
      expect(metrics.recordSubmission).not.toHaveBeenCalled();
    });

    it('records a form submitted on create as created and submitted', async () => {
      await createHandler(createRequest({ submit: true }), createRes(), jest.fn());

      expect(metrics.recordFormCreated).toHaveBeenCalledTimes(1);
      expect(metrics.recordFormCreated).toHaveBeenCalledWith(expect.any(FormEntity), true);
      expect(metrics.recordSubmission).toHaveBeenCalledTimes(1);
      expect(metrics.recordSubmission).toHaveBeenCalledWith(expect.objectContaining({ status: FormStatus.Submitted }));
    });

    it('records the saved draft but no submission when submit on create fails', async () => {
      validationService.validate.mockImplementationOnce(() => {
        throw new Error('invalid');
      });
      const next = jest.fn();

      await createHandler(createRequest({ submit: true }), createRes(), next);

      expect(next).toHaveBeenCalledWith(expect.any(Error));
      expect(metrics.recordFormCreated).toHaveBeenCalledTimes(1);
      expect(metrics.recordFormCreated).toHaveBeenCalledWith(expect.any(FormEntity), false);
      expect(metrics.recordSubmission).not.toHaveBeenCalled();
    });

    it('passes the dry run flag of the form so dry runs are not counted', async () => {
      await createHandler(createRequest({ submit: true, dryRun: true }), createRes(), jest.fn());

      expect(metrics.recordFormCreated).toHaveBeenCalledWith(expect.objectContaining({ dryRun: true }), true);
      expect(metrics.recordSubmission).toHaveBeenCalledWith(expect.objectContaining({ dryRun: true }));
    });

    it('records nothing when the form is not created', async () => {
      const req = createRequest({});
      req.user = { tenantId, id: 'nobody', name: 'Nobody', roles: [] } as User;

      await createHandler(req, createRes(), jest.fn());

      expect(metrics.recordFormCreated).not.toHaveBeenCalled();
    });
  });

  describe('formOperation', () => {
    it('records a successful submit once', async () => {
      const form = aForm();

      await operationHandler(
        { user: intakeApp, body: { operation: SUBMIT_FORM_OPERATION }, form } as unknown as Request,
        createRes(),
        jest.fn(),
      );

      expect(metrics.recordSubmission).toHaveBeenCalledTimes(1);
      expect(metrics.recordSubmission).toHaveBeenCalledWith(form);
    });

    it('records nothing when the submit fails', async () => {
      const next = jest.fn();

      await operationHandler(
        {
          user: intakeApp,
          body: { operation: SUBMIT_FORM_OPERATION },
          form: aForm({ status: FormStatus.Submitted }),
        } as unknown as Request,
        createRes(),
        next,
      );

      expect(next).toHaveBeenCalled();
      expect(metrics.recordSubmission).not.toHaveBeenCalled();
    });

    it('records nothing for an operation other than submit', async () => {
      await operationHandler(
        {
          user: admin,
          body: { operation: ARCHIVE_FORM_OPERATION },
          form: aForm({ status: FormStatus.Submitted }),
        } as unknown as Request,
        createRes(),
        jest.fn(),
      );

      expect(metrics.recordSubmission).not.toHaveBeenCalled();
    });
  });

  describe('deleteForm', () => {
    it.each([FormStatus.Draft, FormStatus.Locked])('records user deletion of a %s form', async (status) => {
      const form = aForm({ status });

      await deleteHandler({ user: admin, form } as unknown as Request, createRes(), jest.fn());

      expect(metrics.recordDraftDeleted).toHaveBeenCalledWith(form, 'user');
    });

    it.each([FormStatus.Submitted, FormStatus.Archived])(
      'records nothing for deletion of a %s form',
      async (status) => {
        await deleteHandler({ user: admin, form: aForm({ status }) } as unknown as Request, createRes(), jest.fn());

        expect(metrics.recordDraftDeleted).not.toHaveBeenCalled();
      },
    );

    it('records nothing when the form was not deleted', async () => {
      repository.delete.mockResolvedValueOnce(false);

      await deleteHandler({ user: admin, form: aForm() } as unknown as Request, createRes(), jest.fn());

      expect(metrics.recordDraftDeleted).not.toHaveBeenCalled();
    });
  });
});

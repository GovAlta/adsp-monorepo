import type { HttpMethod, Permission, PermissionCatalogue } from '../types';

const service = 'urn:ads:platform:form-service';

const permission = (
  id: string,
  name: string,
  description: string,
  group: string,
  endpoints: [HttpMethod, string][],
): Permission => ({
  id,
  name,
  description,
  service,
  group,
  endpoints: endpoints.map(([method, path]) => ({ method, path })),
});

export const formCatalogue = (): PermissionCatalogue => ({
  groups: [
    { id: 'formDefinitions', service, name: 'Form definitions' },
    { id: 'forms', service, name: 'Forms' },
    { id: 'submissions', service, name: 'Submissions' },
    { id: 'dataRegisters', service, name: 'Data registers' },
    { id: 'accessRequests', service, name: 'Access requests' },
  ],
  permissions: [
    permission('formDefinition.read', 'View form definitions', 'Retrieve existing form definitions.', 'formDefinitions', [
      ['GET', '/form/v1/definitions'],
      ['GET', '/form/v1/definitions/:definitionId'],
    ]),
    permission('formDefinition.create', 'Create form definitions', 'Create new form definitions.', 'formDefinitions', [
      ['POST', '/form/v1/definitions'],
    ]),
    permission(
      'formDefinition.update',
      'Update form definitions',
      'Modify existing form definitions, including schemas, roles, lifecycle, submission actions and schedules.',
      'formDefinitions',
      [
        ['PUT', '/form/v1/definitions/:definitionId'],
        ['PATCH', '/form/v1/definitions/:definitionId'],
        ['PUT', '/form/v1/definitions/:definitionId/schemas'],
        ['PUT', '/form/v1/definitions/:definitionId/roles'],
        ['PATCH', '/form/v1/definitions/:definitionId/lifecycle'],
        ['PATCH', '/form/v1/definitions/:definitionId/submission-actions'],
        ['PUT', '/form/v1/definitions/:definitionId/schedule'],
      ],
    ),
    permission('formDefinition.delete', 'Delete form definitions', 'Remove existing form definitions.', 'formDefinitions', [
      ['DELETE', '/form/v1/definitions/:definitionId'],
    ]),
    permission('form.read', 'View forms', 'Retrieve existing forms and their associated data.', 'forms', [
      ['GET', '/form/v1/forms'],
      ['GET', '/form/v1/forms/:formId'],
      ['GET', '/form/v1/forms/:formId/data'],
    ]),
    permission('form.create', 'Create forms', 'Create new form instances, optionally submitting them immediately.', 'forms', [
      ['POST', '/form/v1/forms'],
    ]),
    permission('form.save', 'Save form data', 'Save or update the data associated with an existing draft form.', 'forms', [
      ['PUT', '/form/v1/forms/:formId/data'],
    ]),
    permission(
      'form.executeOperation',
      'Execute form operations',
      'Submit, unlock, archive or return forms to draft, or send applicant verification codes, subject to service-level authorization.',
      'forms',
      [['POST', '/form/v1/forms/:formId']],
    ),
    permission('form.delete', 'Delete forms', 'Delete existing forms and their associated files.', 'forms', [
      ['DELETE', '/form/v1/forms/:formId'],
    ]),
    permission('formSubmission.read', 'View form submissions', 'Retrieve existing form submissions.', 'submissions', [
      ['GET', '/form/v1/forms/:formId/submissions'],
      ['GET', '/form/v1/forms/:formId/submissions/:submissionId'],
      ['GET', '/form/v1/submissions'],
      ['GET', '/form/v1/submissions/:submissionId'],
    ]),
    permission(
      'formSubmission.setDisposition',
      'Set submission disposition',
      'Assign a configured disposition state to a form submission and provide a reason for the change.',
      'submissions',
      [['POST', '/form/v1/forms/:formId/submissions/:submissionId']],
    ),
    permission('formSubmission.addNote', 'Add submission notes', 'Add notes to an existing form submission.', 'submissions', [
      ['POST', '/form/v1/forms/:formId/submissions/:submissionId/notes'],
    ]),
    permission(
      'formSubmission.deleteNote',
      'Delete submission notes',
      'Remove notes associated with a form submission.',
      'submissions',
      [['DELETE', '/form/v1/forms/:formId/submissions/:submissionId/notes/:noteId']],
    ),
    permission('formSubmission.delete', 'Delete form submissions', 'Delete existing form submissions.', 'submissions', [
      ['DELETE', '/form/v1/submissions/:submissionId'],
    ]),
    permission('dataRegister.read', 'View data registers', 'Retrieve existing data registers.', 'dataRegisters', [
      ['GET', '/form/v1/registers'],
      ['GET', '/form/v1/registers/:name'],
    ]),
    permission('dataRegister.create', 'Create data registers', 'Create new data registers.', 'dataRegisters', [
      ['POST', '/form/v1/registers'],
    ]),
    permission('dataRegister.update', 'Update data registers', 'Modify existing data registers.', 'dataRegisters', [
      ['PATCH', '/form/v1/registers/:name'],
    ]),
    permission('dataRegister.delete', 'Delete data registers', 'Delete existing data registers.', 'dataRegisters', [
      ['DELETE', '/form/v1/registers/:name'],
    ]),
    permission(
      'formAccess.readRequirements',
      'View access requirements',
      'Retrieve the information requirements for requesting access to a restricted form.',
      'accessRequests',
      [['GET', '/form/v1/definitions/:definitionId/registration']],
    ),
    permission('formAccess.create', 'Request form access', 'Submit a request for access to a restricted form.', 'accessRequests', [
      ['POST', '/form/v1/definitions/:definitionId/access-requests'],
    ]),
    permission('formAccess.read', 'View access requests', 'Retrieve form access requests.', 'accessRequests', [
      ['GET', '/form/v1/definitions/:definitionId/access-requests'],
      ['GET', '/form/v1/definitions/:definitionId/access-requests/:id'],
    ]),
    permission(
      'formAccess.review',
      'Review access requests',
      'Approve or reject requests for access to a restricted form.',
      'accessRequests',
      [['PATCH', '/form/v1/definitions/:definitionId/access-requests/:requestId']],
    ),
    permission('formAccess.delete', 'Delete access requests', 'Remove form access request records.', 'accessRequests', [
      ['DELETE', '/form/v1/definitions/:definitionId/access-requests'],
    ]),
  ],
});

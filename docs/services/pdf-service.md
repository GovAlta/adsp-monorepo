---
layout: page
title: PDF service
parent: Services
---

# PDF service

PDF service provides utility PDF operations like generation of PDFs from templates. For a more in-depth description of how the service works, please see the [PDF Tutorial](/adsp-monorepo/tutorials/pdf-service/introduction.html)

## Client roles

client `urn:ads:platform:pdf-service`

| name          | description                                                                                                          |
| :------------ | :------------------------------------------------------------------------------------------------------------------- |
| pdf-admin     | Administrator role for the PDF service. This role grants the ability to create, update, and delete PDF templates.    |
| pdf-generator | Generator role for the PDF service. This role grants the ability to generate PDF files from templates and read jobs. |

Both roles are included in the tenant admin role. Reading templates does not need a role: any authenticated user of the tenant can list and get them.

## Tenancy

Templates and jobs belong to a tenant.

- **Tenant users and service accounts** always act on the tenant of their token. Any `tenantId` query parameter is ignored.
- **Core (platform) users and service accounts** act on the tenant given by the `tenantId` query parameter (for example, `?tenantId=urn:ads:platform:tenant-service:v2:/tenants/{id}`). They must set it when creating, updating, or deleting templates, and when generating PDFs. Without it, listing and getting templates returns only platform templates.
- **Platform versus tenant templates.** The templates available to a tenant combine the tenant's own templates with _platform_ templates configured by ADSP for all tenants. A platform template replaces a tenant template with the same ID. Platform templates can't be changed by a tenant: creating, updating, or deleting a template with the ID of a platform template responds `409`.
- **Isolation.** A template ID that exists only in another tenant responds `404`. A job of another tenant also responds `404`.
- **Role scope.** pdf-admin and pdf-generator can be held in the tenant, or by a core user, for template management, generation and reading jobs (`GET /jobs/{jobId}`). Core users must set `tenantId`.

## API overview

All endpoints are under `https://pdf-service.adsp.alberta.ca/pdf/v1` and require a bearer token. See the [API documentation](https://api.adsp.alberta.ca) for request and response schemas.

| Area      | Endpoints                                                                            | Required role                     |
| :-------- | :----------------------------------------------------------------------------------- | :-------------------------------- |
| Templates | `GET /templates`, `GET /templates/{templateId}`                                      | Any authenticated user            |
|           | `POST /templates`, `PATCH /templates/{templateId}`, `DELETE /templates/{templateId}` | pdf-admin                         |
| Jobs      | `POST /jobs`                                                                         | pdf-generator                     |
|           | `GET /jobs/{jobId}`                                                                  | pdf-generator                     |

Templates can also be managed directly in the [configuration service](configuration-service.md) under `platform:pdf-service`, or in the tenant admin app. Generated PDFs are downloaded through the [file service](file-service.md); the PDF service has no download endpoint.

## Concepts

### PDF template

_Templates_ represent a standard PDF document with template variables for its contents. A template has a body (`template`), and optional `header`, `footer`, and `additionalStyles` (CSS shared by the body, header, and footer). Content is HTML with [Handlebars](/adsp-monorepo/tutorials/pdf-service/handlebars.html) expressions, evaluated with a context of `{ data }`, so variables look like {% raw %}`{{ data.myProperty }}`{% endraw %}. Templates are stored in the configuration service. The template ID is derived from its name when it is created through the API.

### Job

PDF service generates PDFs asynchronously using a job queue. _Jobs_ represent the state of a generation request:

1. `POST /jobs` checks the template, the role, and the optional file type, then creates a job with status `queued`, puts it on the work queue, and sends `pdf-generation-queued`. It responds with the job straight away.
2. A worker renders the template with the request's `data` using [Puppeteer](/adsp-monorepo/tutorials/pdf-service/puppeteer.html), and uploads the PDF to the [file service](file-service.md). The file name's extension is replaced with `.pdf`, and the file's record ID is the request's `recordId`, or the job ID.
3. When the upload succeeds, the job status changes to `completed` with a `result` that holds the file `id`, `urn`, and `filename`, and `pdf-generated` is sent.
4. If generation fails, the work item may be retried. When it fails without a retry, the job status changes to `failed` and `pdf-generation-failed` is sent with the error.

Job state is kept for about 24 hours after its last update; after that `GET /jobs/{jobId}` responds `404`. The generated file is kept by the file service according to its file type.

### File type

Generated PDFs are uploaded as the `generated-pdf` file type by default. It is readable by pdf-generator, and its files are deleted after 30 days. To keep PDFs longer or control who can read them, create your own file type in the file service and set `fileType` in the request. The PDF service uploads with a platform service account, so the file type needs `urn:ads:platform:tenant-service:platform-service` in its update roles. The service also registers `pdf-template-assets`, an anonymously readable file type for images used in templates.

## Events

The PDF service sends the following domain events under the `pdf-service` namespace. Each event's `correlationId` is the job ID, and its `context` is the request's `context` plus `jobId` and `templateId`.

| Event                   | Description                                                                                     |
| :---------------------- | :---------------------------------------------------------------------------------------------- |
| `pdf-generation-queued` | A generation job was queued. Payload has `jobId`, `templateId`, and `requestedBy`.              |
| `pdf-generated`         | A PDF was generated and uploaded. Payload also has `file` with the `id`, `urn`, and `filename`. |
| `pdf-generation-failed` | A generation job failed. Payload has `jobId`, `templateId`, `requestedBy`, and `error`.         |

These events are available on the [push service](push-service.md) stream `pdf-generation-updates`, for subscribers with the pdf-generator role. The PDF service doesn't consume events from other services.

## Audit actions

PDF service records audit events in the `pdf-service` namespace of the [audit service](audit-service.md). Records are written to the tenant of the job or template. All actions are version 1, and their retention class is derived from the category.

| action | category | severity | retention class | recorded when |
|:-|:-|:-|:-|:-|
| job.created | runtime | info | standard | A PDF generation job is queued through `POST /pdf/v1/jobs`. |
| job.generated | runtime | info | standard | A generation job finishes: status `success` when the PDF is stored in file service, with the resulting `fileId` in the metadata, or status `failure` when the job fails, with the `error` in the metadata. |
| template.created | administrative | info | compliance | A template is created through `POST /pdf/v1/templates`. |
| template.updated | administrative | warning | compliance | A template is updated through `PATCH /pdf/v1/templates/{templateId}`, with the names of the changed fields as `changedFields` in the metadata. |
| template.deleted | administrative | warning | compliance | A template is deleted through `DELETE /pdf/v1/templates/{templateId}`. |

Job records have the job as the resource (`{ type: 'pdf-job', id: <job ID>, name: <filename> }`), the `recordId` of the generated file as the correlation ID, and the `templateId`, `filename`, `fileType` and `recordId` in the metadata. Since file service uses the same `recordId` as the correlation ID, the `fileId` and correlation ID link a job to the `file.uploaded` record of the generated file. `job.generated` is recorded by the job worker after generation completes, with the requester of the job as the actor; a failure is recorded only when the job is marked failed, not on an attempt that will be retried. Failures are found by filtering on `status=failure`.

Template records have the template as the resource (`{ type: 'pdf-template', id: <template ID>, name: <name> }`) and the `templateId` and `name` in the metadata. Template changes made directly in the [configuration service](configuration-service.md) rather than through the PDF service API are recorded only in the `configuration-service` namespace; changes through the PDF service API are recorded in both. Reads of templates and job status are not recorded.

Audit failures are logged by the SDK and do not fail the PDF operation. The PDF service account requires the `audit-writer` role of `urn:ads:platform:audit-service`.

Audit recording is on by default. Set the environment variable `PDF_AUDIT_ENABLED=false` on PDF service to turn it off, or `true` to turn it on regardless of the SDK `AUDIT_ENABLED` variable, which applies when `PDF_AUDIT_ENABLED` is not set. The action catalog is still registered while recording is off, so turning it back on needs only a restart.

## Metrics

PDF service records tenant usage metrics with the OpenTelemetry meter provider from `initializePlatform`, so they are exported only when the service is given a metrics endpoint (`OTEL_EXPORTER_OTLP_ENDPOINT`). Every series carries `adsp_tenant_id`, the id at the end of the tenant URN (for example `64d4eef5abc788a358dece8c` for `urn:ads:platform:tenant-service:v2:/tenants/64d4eef5abc788a358dece8c`). Job ids, file names and error text are never labels.

| Metric (Prometheus name) | Type | Labels | Recorded when |
| :- | :- | :- | :- |
| `adsp.pdf.generation.requested` (`adsp_pdf_generation_requested_total`) | Counter | `adsp_tenant_id`, `template_id` | `POST /jobs` has put the job on the work queue, just before `pdf-generation-queued` is sent. Retries of the work item are not counted. |
| `adsp.pdf.generation.completed` (`adsp_pdf_generation_completed_total`) | Counter | `adsp_tenant_id`, `template_id`, `outcome` | The worker sends `pdf-generated` (`outcome="success"`) or `pdf-generation-failed` (`outcome="failure"`). A failed attempt that will be retried is not counted. |
| `adsp.pdf.generation.duration` (`adsp_pdf_generation_duration_seconds`) | Histogram, seconds | `adsp_tenant_id`, `outcome` | At each completion, the time from the work item's queued timestamp to completion. Buckets: 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60, 120, 300, 600. |
| `adsp.pdf.generation.duration.max` (`adsp_pdf_generation_duration_max_seconds`) | Gauge, seconds | `adsp_tenant_id`, `outcome` | The longest duration since the previous collection on that pod; reset after each collection, so it reports `0` in a window with no completions. |

`requested` is counted on the API pods and the others on the job pods, so sum across replicas (`service_instance_id`). The duration series have no `template_id` label.

The tenant PDF summary report (`apps/tenant-management-gateway/src/reports/handlers/pdf/summary.ts`) reads value-service rollups of the PDF events today. Each of its fields maps to the metrics as follows, over the report period:

| Summary field | Value-service source today | Metric equivalent |
| :- | :- | :- |
| `pdfRequested` | sum of `pdf-service:pdf-generation-queued:count` | increase of `requested` |
| `pdfGenerated` | sum of `pdf-service:pdf-generated:count` | increase of `completed{outcome="success"}` |
| `pdfFailed` | sum of `pdf-service:pdf-generation-failed:count` | increase of `completed{outcome="failure"}` |
| `unreconciled` | `max(pdfRequested - pdfGenerated, 0)`, so it includes failed jobs | `requested - completed{outcome="success"}` reproduces today's value; `requested - completed` (both outcomes) is the jobs still in flight or lost |
| `generationDuration` | average of `pdf-service:pdf-generation:duration` (successful jobs only), total over count | `duration_sum / duration_count` for `outcome="success"` |
| `generationDurationMax` | maximum of `pdf-service:pdf-generation:duration` | `max_over_time` of `duration.max{outcome="success"}` |
| `templatesUsed` | distinct `templateId` in the context of the three PDF events | number of `template_id` values whose `requested` or `completed` increased |

Expected differences from the value-service figures: the event service rounds durations to whole seconds and measures from the `pdf-generation-queued` event, which is sent just after the work item is queued, while the histogram keeps fractions of a second from the work item timestamp; and a job that straddles the period boundary is counted in the period of each recording point, as the events are. A job whose status update fails after its PDF is uploaded is counted with both outcomes, matching the two events it sends.

## Code examples

### Configure a template

Users with the pdf-admin role can create a template. The ID is derived from the name, so this creates `submission-summary`.

{% raw %}

```typescript
const response = await fetch('https://pdf-service.adsp.alberta.ca/pdf/v1/templates', {
  method: 'POST',
  headers: {
    Authorization: `Bearer ${accessToken}`,
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({
    name: 'Submission summary',
    description: 'Provides a summary of the submission',
    // HTML with handlebars template string
    template: '<p>Submitted by {{ data.applicant.name }}</p>',
  }),
});

const { id } = await response.json();
```

{% endraw %}

Templates can also be configured using the [configuration service](configuration-service.md).

```typescript
const configurationServiceUrl = 'https://configuration-service.adsp.alberta.ca';
const request = {
  operation: 'UPDATE',
  update: {
    'submission-summary': {
      id: 'submission-summary',
      name: 'Submission summary',
      description: 'Provides a summary of the submission',
      // HTML with handlebars template string
      template,
    },
  },
};

await fetch(`${configurationServiceUrl}/configuration/v2/configuration/platform/pdf-service`, {
  method: 'PATCH',
  headers: {
    Authorization: `Bearer ${accessToken}`,
    'Content-Type': 'application/json',
  },
  body: JSON.stringify(request),
});
```

### Create a PDF generation job

Generated PDFs are uploaded to the [file service](file-service.md) and the _file type_ used can be specified in the request. This allows you to generate a PDF file that can be directly downloaded by authorized users. The service responds `400` if the file type doesn't exist.

{% raw %}

```typescript
const request = {
  operation: 'generate',
  templateId: 'submission-summary',
  filename: 'my-submission-summary.pdf',
  fileType: 'submission-documents',
  // Template is hydrated with a context of { data }; variables in the template should look like {{ data.myProperty }}.
  data: { applicant: { name: 'Test User' } },
};

const response = await fetch('https://pdf-service.adsp.alberta.ca/pdf/v1/jobs', {
  method: 'POST',
  headers: {
    Authorization: `Bearer ${accessToken}`,
    'Content-Type': 'application/json',
  },
  body: JSON.stringify(request),
});

const { urn, id: jobId, status } = await response.json();
```

{% endraw %}

### Retrieving the generated PDF

Poll the job until its status is `completed` (or `failed`), then download the file from the file service.

```typescript
const response = await fetch(`https://pdf-service.adsp.alberta.ca/pdf/v1/jobs/${jobId}`, {
  method: 'GET',
  headers: {
    Authorization: `Bearer ${accessToken}`,
  },
});

const { status, result } = await response.json();

if (status === 'completed') {
  await fetch(`https://file-service.adsp.alberta.ca/file/v1/files/${result.id}/download`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${accessToken}` },
  });
}
```

Instead of polling, you can listen for `pdf-service:pdf-generated` on the `pdf-generation-updates` stream of the [push service](push-service.md), and read the file ID from `event.payload.file.id`.

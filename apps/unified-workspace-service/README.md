# ADSP Unified Workspace service

The backend for the ADSP Unified Workspace app. It serves the app's `/api` routes. Users sign in through Token Handler,
which keeps their session and forwards their core realm token with each `/api` request.

## Access

- Every `/api` route needs a signed-in user, except `/api/session`. Routes mounted in `src/app.ts` after
  `requireSignIn` are protected without extra code.
- The forwarded token is verified against the core realm's signing keys (`src/auth.ts`); a request without one is
  anonymous, and an invalid one gets 401.
- Routes that read data across tenants also need a platform role (`requirePlatformRole` in `src/access.ts`). The Audit
  Log, Event Logs, Feedback and Form Statistics routes need the platform admin role (`requirePlatformAdmin`).

## Audit Log

Platform admins read every tenant's audit events through these routes. Everyone else reads them in the app, with their
own token for each tenant, through Token Handler's `audit-service` target.

| Route                    | Purpose                                                                                                                                       |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/audit/pages`  | One page across the named tenants: `{ tenants: [{ id }], query, top, after? }`, 1 to 1000 tenants, `top` up to 50; returns `{ events, next }` |
| `GET /api/audit/actions` | Services and their action names: the core services, or one tenant's too with `?tenantId=`                                                     |

- Both read with the service account, which needs the core `audit-reader` role of `urn:ads:platform:audit-service`.
- The pages route makes one call to audit-service's `POST /audit/v1/events/tenants`, which merges the tenants and
  records the read (`events.list-all` or `events.list`, the service account as actor) in each tenant whose events it
  returns. The workspace adds no entry for it. A refused request is recorded as `tenant-data.viewed`, once, in the
  first tenant it names.
- The query's `excludeActions` (comma-separated `namespace:action` pairs) and `excludeActionsBy` (an actor ID) are
  passed to audit-service, which leaves those actions out, only when that actor made them if one is named. The app uses
  them to hide the workspace's own reads unless asked to show them; `/api/session` gives a signed-in user the
  workspace's actor ID as `workspaceActorId`.
- Events are returned with only the timestamp, service, action, severity and actor (name, else email, else ID; service
  accounts by service name; never the name typed into a failed sign-in).
- audit-service is called with axios, not the built-in `fetch`: Node's bundled undici before 7.30.4 can crash the
  process when a server closes a response it has paused.

## Event Logs

Platform admins read every tenant's event log through this route. Everyone else reads it in the app, with their own
token for each tenant, through Token Handler's `value-service` target.

| Route                    | Purpose                                                                                                           |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| `POST /api/events/pages` | The next page of each named tenant: `{ tenants: [{ id, after? }], query, top }`, 1 to 100 tenants, `top` up to 50 |

- It reads value-service's event log with the service account, which needs the core `value-reader` role of
  `urn:ads:platform:value-service`, and calls it with axios for the same reason as the Audit Log.
- The query takes `occurredFrom` and `occurredTo` (at most 31 days apart), and optionally the event's `namespace` and
  `name` and a `correlationId`.
- Each tenant read is recorded as `tenant-data.viewed` in that tenant. A refused request is recorded once, in the first
  tenant it names.
- Events are returned with only the timestamp, service, event name and correlation ID, never the payload.

## Feedback

Platform admins read every tenant's feedback through these routes. Everyone else reads it in the app, with their own
token for each tenant, through Token Handler's `feedback-service` target.

| Route                        | Purpose                                                                                                                                               |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/feedback/pages`   | The next page of each named tenant: `{ tenants: [{ id, after? }], query, top }`, 1 to 100 tenants, `top` up to 50                                     |
| `GET /api/feedback/sites`    | The sites in one tenant's feedback configuration, with `?tenantId=`                                                                                   |
| `POST /api/feedback-exports` | Records a feedback export the app made: `{ tenantId, occurredFrom, occurredTo, sites?, status, recordCount? }`. Open to any signed-in user, see below |

- Both read with the service account and call with axios for the same reason as the Audit Log. Feedback needs the core
  `feedback-reader` role of `urn:ads:platform:feedback-service`; the sites come from the tenant's
  `platform:feedback-service` configuration.
- The query takes `occurredFrom` and `occurredTo` (at most 366 days apart, so 12 months of custom dates fit), and optionally a `site`.
- Each tenant read is recorded as `tenant-data.viewed` in that tenant. A refused request is recorded once, in the first
  tenant it names.
- Feedback is returned with only the time, site, view, rating, comment and technical issue, never the correlation ID.
  feedback-service removes personal information from comments before it stores them.
- The app exports a single tenant's feedback as a CSV, built in the browser from the same reads as the list, for the
  tenant's sites (or all of them) and a time range of at most 12 months. Cells that start with a formula character are
  prefixed with `'`, and the feedback ID is a hash of the exported fields, since feedback-service gives submissions no ID.
- `POST /api/feedback-exports` takes one tenant, refuses a range over 366 days, and refuses a user who isn't a platform
  admin or a member of the tenant with `feedback-reader`. It records `tenant-data.exported` in that tenant with the user,
  the period, the sites and the number of rows, whether the export succeeded or failed.

## Form Statistics

Platform admins read every tenant's form definitions and their submission counts through this route. Everyone else reads
them in the app, with their own token for each tenant, through Token Handler's `form-service` target.

| Route                                  | Purpose                                                          |
| -------------------------------------- | ---------------------------------------------------------------- |
| `GET /api/form-statistics?tenantRealm` | The form definitions of one tenant, with their submission counts |

- It needs the platform admin role. It reads form-service's `/form/v1/definitions` for the tenant with the service
  account, which needs the core `form-admin` role of `urn:ads:platform:form-service`.
- Each definition is returned with only its ID, name, description, created date, submission count, who can fill it in
  (anonymous, restricted or signed-in) and its applicant roles. Submitted forms and their data are never read.
- The count is of submitted forms, excluding dry runs.
- The app reads each tenant separately, so one slow or failing tenant doesn't hold back the others.

## Announcements and broadcasts

Announcements are stored in the `unified-workspace-service:announcements` configuration, which anyone can read.
A platform admin or operator can also email an announcement to the admins of the tenants they pick, or of all tenants.

| Route                                         | Purpose                                                                                                                |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `GET /api/announcements/broadcast-tenants`    | Tenants with their admin email, to choose who to email                                                                 |
| `POST /api/announcements/:id/broadcast`       | Email the announcement to `{ tenantIds: [...] }` or `{ tenantIds: 'all' }`; responds `409` if it was already broadcast |
| `GET /api/announcements/:id/broadcast-status` | Per tenant: sent, failed, pending or no email on file                                                                  |

All three need a platform role. The service checks the role, then makes every call with its own service account, so
platform users need no extra roles of their own.

- Each broadcast sends one `unified-workspace-service:announcement-broadcast` event per tenant that has an admin email,
  with the tenant as the event's tenant and `<announcementId>:<tenantId>` as the correlation ID. Tenants without an admin
  email get no event.
- The first broadcast registers the core notification type `platform-broadcast` in `platform:notification-service`: email
  only, no subscribers, addressed from `payload.recipientEmail`.
- Delivery status comes from the `notification-sent` and `notification-send-failed` events that notification-service
  records in the event log.
- Which tenants were targeted is kept in the `unified-workspace-service:announcement-broadcasts` configuration, which is
  not publicly readable. Only platform users are told which announcements were broadcast.
- Notification-service already audits each email sent and each final failure, so there is no separate audit entry.

The service account (`urn:ads:platform:unified-workspace-service` in the core realm) needs these roles, granted
separately in each environment.

| Action                                   | Client                                   | Role                   |
| ---------------------------------------- | ---------------------------------------- | ---------------------- |
| Save announcements and broadcast records | `urn:ads:platform:configuration-service` | `configuration-admin`  |
| Register the broadcast notification type | `urn:ads:platform:configuration-service` | `configuration-admin`  |
| Send a broadcast                         | `urn:ads:platform:event-service`         | `event-sender`         |
| Read delivery status and Event Logs      | `urn:ads:platform:value-service`         | `value-reader`         |
| Read Feedback                            | `urn:ads:platform:feedback-service`      | `feedback-reader`      |
| List deleted tenants (platform admins)   | `urn:ads:platform:tenant-service`        | `tenant-service-admin` |
| Read form definitions (platform admins)  | `urn:ads:platform:form-service`          | `form-admin`           |

## Configuration

| Variable                                                       | Meaning                                                                                   |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `PORT`                                                         | Port to listen on                                                                         |
| `DIRECTORY_URL`                                                | URL of the directory service                                                              |
| `KEYCLOAK_ISSUER`                                              | Issuer URL of the core realm                                                              |
| `KEYCLOAK_SERVICE_CLIENT_ID`, `KEYCLOAK_SERVICE_CLIENT_SECRET` | The service account used for platform-only views                                          |
| `PLATFORM_ROLE_CLIENT_ID`                                      | Keycloak client whose `platform-admin` and `platform-operator` roles give a platform role |
| `TENANT_METRICS_URL`                                           | Tenant metrics gateway URL for the Reports page's usage dashboard links; empty hides them |

The service doesn't start unless `DIRECTORY_URL` and `KEYCLOAK_ISSUER` are URLs and `KEYCLOAK_SERVICE_CLIENT_SECRET` is
at least 16 characters.

## Local development

```bash
npx nx serve unified-workspace-service
npx nx test unified-workspace-service
npx nx lint unified-workspace-service
```

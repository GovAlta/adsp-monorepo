# ADSP Unified Workspace service

The backend for the ADSP Unified Workspace app. It signs users in with Keycloak, keeps their session, and serves the
app's `/api` routes.

## Access

- Every `/api` route needs a signed-in user, except `/api/auth/*` and `/api/session`. Routes mounted in `src/app.ts`
  after `requireSignIn` are protected without extra code.
- Routes that read data across tenants also need a platform role (`requirePlatformRole` in `src/access.ts`). The role
  is worked out once at sign-in and kept in the session.

## Configuration

| Variable | Meaning |
| --- | --- |
| `PORT` | Port to listen on |
| `DIRECTORY_URL` | URL of the directory service |
| `APP_BASE_URL` | The app's URL, for CORS and sign-in redirects |
| `SESSION_SECRET` | Secret for the session and sign-in cookies |
| `KEYCLOAK_ISSUER` | Issuer URL of the realm people sign in to |
| `KEYCLOAK_AUDIENCE`, `KEYCLOAK_CLIENT_SECRET` | The sign-in client |
| `KEYCLOAK_SERVICE_CLIENT_ID`, `KEYCLOAK_SERVICE_CLIENT_SECRET` | The service account used for ADSP service calls |

The service doesn't start unless `DIRECTORY_URL` is set and `SESSION_SECRET` and `KEYCLOAK_CLIENT_SECRET` are at least
16 characters.

## Local development

```bash
npx nx serve unified-workspace-service
npx nx test unified-workspace-service
npx nx lint unified-workspace-service
```

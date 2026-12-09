# ADSP Unified Workspace service

The backend for the ADSP Unified Workspace app. It serves the app's `/api` routes. Users sign in through Token Handler,
which keeps their session and forwards their core realm token with each `/api` request.

## Access

- Every `/api` route needs a signed-in user, except `/api/session`. Routes mounted in `src/app.ts` after
  `requireSignIn` are protected without extra code.
- The forwarded token is verified against the core realm's signing keys (`src/auth.ts`); a request without one is
  anonymous, and an invalid one gets 401.
- Routes that read data across tenants also need a platform role (`requirePlatformRole` in `src/access.ts`).

## Configuration

| Variable | Meaning |
| --- | --- |
| `PORT` | Port to listen on |
| `DIRECTORY_URL` | URL of the directory service |
| `KEYCLOAK_ISSUER` | Issuer URL of the core realm |
| `KEYCLOAK_SERVICE_CLIENT_ID`, `KEYCLOAK_SERVICE_CLIENT_SECRET` | The service account used for platform-only views |
| `PLATFORM_ROLE_CLIENT_ID` | Keycloak client whose roles give a platform role where RoleBindings can't be read |
| `TENANT_SIGN_IN_MODE` | How the app signs in to each tenant: `redirects` (default) or `frames` |

The service doesn't start unless `DIRECTORY_URL` and `KEYCLOAK_ISSUER` are URLs and `KEYCLOAK_SERVICE_CLIENT_SECRET` is
at least 16 characters.

## Local development

```bash
npx nx serve unified-workspace-service
npx nx test unified-workspace-service
npx nx lint unified-workspace-service
```

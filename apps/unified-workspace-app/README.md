# ADSP Unified Workspace app

The web app for the ADSP Unified Workspace (AUW): a cross-tenant view of ADSP for platform users and tenant users. It
signs people in through Token Handler, which holds their session and tokens; the browser never holds a token. The app
reads platform data through `unified-workspace-service`'s `/api` routes and each tenant's data with the user's own
token for that tenant.

## Structure

- `src/app/App.tsx`: picks the shell from the session: public, signed-in user, or platform user.
- `src/app/shells/`: page layout and menus. `AuthenticatedShell` only shows pages that don't read other tenants' data.
- `src/app/views/`: one file per page.
- `src/app/tokenHandler.ts`: sign-in and sign-out URLs, and `apiFetch` and `tenantFetch`, which add Token Handler's
  CSRF header to requests that change data.
- `src/app/tenantConnections.ts`: signs in to each of the user's tenants after the core sign-in. It runs Keycloak's
  third-party cookie check in a hidden frame, then uses hidden frames where it passes and full-page redirects elsewhere.
- `src/sign-in-complete.html`: the page every sign-in returns to.
- `api.conf`: nginx config, shipped with the build. It proxies `/token-handler/v1/multi-tenant/` to Token Handler, and
  `/api/` to `unified-workspace-service` through Token Handler's core target.

## Local development

Needs Node, Docker or Podman, and `oc login` to `adsp-dev`. From the repo root:

```bash
npm run auw:local
```

It starts a local Token Handler (with its own Redis container), the AUW service and this app, all using `adsp-dev`'s
Keycloak and platform services. Open http://localhost:4200 when it says it's ready, and sign in with your GoA account;
you see your dev tenants. Ctrl+C stops everything; `npm run auw:local -- --stop` also stops the Redis container.

- The app's dev server proxies `/token-handler/v1/multi-tenant` to the local Token Handler, and `/api` through its core
  target to the local AUW service, the same routes `api.conf` sets up in the cluster (`proxy.conf.json`).
- Everyone signs in to the dev core realm with one shared local development client, whose ID and secret are in the
  `token-handler-local-dev` secret; each run loads it into your local Token Handler. If it's missing, a platform admin
  sets it up and stores it with `npm run auw:local -- --set-core-client`.
- The first run registers your local Token Handler's client in each dev tenant; later runs only register what's
  missing, such as new tenants. Registrations are kept in the Redis container's volume.
- Run Token Handler against `adsp-dev` only this way: it sets `PUBLISH_PLATFORM_CLIENTS=false`, so your local
  `unified-workspace` client isn't published to dev's shared configuration.

```bash
npx nx test unified-workspace-app
npx nx lint unified-workspace-app
```

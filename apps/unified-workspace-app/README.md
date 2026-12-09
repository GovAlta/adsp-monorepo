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
- `src/app/tenantConnections.ts`: signs in to each of the user's tenants after the core sign-in, with full-page
  redirects (`redirects`, the default) or hidden frames (`frames`). The service's `TENANT_SIGN_IN_MODE` picks the mode;
  `?tenantSignIn=frames|redirects` overrides it in one browser and `?tenantSignIn=default` clears that.
- `src/sign-in-complete.html`: the page every sign-in returns to.
- `api.conf`: nginx config, shipped with the build. It proxies `/token-handler/v1/multi-tenant/` to Token Handler, and
  `/api/` to `unified-workspace-service` through Token Handler's core target.

## Local development

```bash
npx nx serve unified-workspace-app
npx nx test unified-workspace-app
npx nx lint unified-workspace-app
```

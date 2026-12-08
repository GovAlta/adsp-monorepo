# ADSP Unified Workspace app

The web app for the ADSP Unified Workspace (AUW): a cross-tenant view of ADSP for platform users and tenant users. It
signs people in through `unified-workspace-service` and reads all data through that service's `/api` routes.

## Structure

- `src/app/App.tsx`: picks the shell from the session: public, signed-in user, or platform user.
- `src/app/shells/`: page layout and menus. `AuthenticatedShell` only shows pages that don't read other tenants' data.
- `src/app/views/`: one file per page.
- `api.conf`: nginx config, shipped with the build, that proxies `/api/` to `unified-workspace-service`.

## Local development

```bash
npx nx serve unified-workspace-app
npx nx test unified-workspace-app
npx nx lint unified-workspace-app
```

import type { User as AdspUser } from '@abgov/adsp-service-sdk';
import type { PlatformRole } from './access';

declare global {
  namespace Express {
    // Optional because the SDK's own strategies build users without it; `auth.ts` always sets it.
    interface User extends AdspUser {
      platformRole?: PlatformRole;
    }
  }
}

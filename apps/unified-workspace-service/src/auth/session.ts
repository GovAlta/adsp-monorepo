import 'express-session';
import type { PlatformRole } from '../session/router';

declare module 'express-session' {
  interface SessionData {
    user?: {
      sub: string;
      email?: string;
      name?: string;
      roles: string[];
      platformRole: PlatformRole;
    };
    accessToken?: string;
    idToken?: string;
    refreshToken?: string;
  }
}

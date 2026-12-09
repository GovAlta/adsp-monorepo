import type { PlatformRole } from './session/router';

export interface WorkspaceUser {
  id: string;
  name?: string;
  email?: string;
  roles: string[];
  platformRole: PlatformRole;
  // The core realm token that Token Handler forwarded, for calls made as the user.
  token: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: WorkspaceUser;
    }
  }
}

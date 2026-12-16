import type { SessionResponse } from './types';

export function isPlatformUser(session: SessionResponse): boolean {
  return session.platformRole === 'admin' || session.platformRole === 'operator';
}

export function isPlatformAdmin(session: SessionResponse): boolean {
  return session.platformRole === 'admin';
}

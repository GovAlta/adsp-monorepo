import { Grant } from './grants';

// The user who signed in to the gateway through the core realm.
export interface GatewayUser {
  // Subject of the core realm token.
  sub: string;
  // Login name in Grafana: core:<sub>, so it can't be confused with a tenant realm account and carries no email.
  login: string;
  // Display name in Grafana.
  name: string;
}

export interface TokenSet {
  accessToken: string;
  refreshToken?: string;
  idToken?: string;
  // When the access token expires, in milliseconds since the epoch.
  expiresAt: number;
}

// A sign-in in progress: what the callback checks and the PKCE verifier it needs.
export interface PendingSignIn {
  state: string;
  nonce: string;
  verifier: string;
  returnTo: string;
}

declare module 'express-session' {
  interface SessionData {
    pending?: PendingSignIn;
    user?: GatewayUser;
    tokens?: TokenSet;
    // The user's grants as of the last check, also saved for the tenant metrics filter.
    grants?: Grant[];
    grantsCheckedAt?: number;
  }
}

import type { RegistrableClient, RegistrationView } from '@core-services/permission-catalogue';

export const REGISTRATION_GONE_MESSAGE = 'This registration no longer exists.';
export const CORE_SESSION_EXPIRED_MESSAGE = 'Your ADSP admin session expired. Sign in again.';
export const CORE_SESSION_EXPIRED_SAVE_MESSAGE = 'Your ADSP admin session expired. Sign in again, then save.';

export type EditTarget = { view: RegistrationView } | { client: RegistrableClient };

export const targetClientId = (target: EditTarget): string =>
  'view' in target ? target.view.clientId : target.client.clientId;

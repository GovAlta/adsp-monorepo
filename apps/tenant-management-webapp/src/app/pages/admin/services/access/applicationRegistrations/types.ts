import type { RegistrableClient, RegistrationView } from '@core-services/permission-catalogue';

export const REGISTRATION_GONE_MESSAGE = 'This registration no longer exists.';

export type EditTarget = { view: RegistrationView } | { client: RegistrableClient };

export const targetClientId = (target: EditTarget): string =>
  'view' in target ? target.view.clientId : target.client.clientId;

import type { RegistrableClient, RegistrationView } from '@core-services/permission-catalogue';

export type EditTarget = { view: RegistrationView } | { client: RegistrableClient };

export const targetClientId = (target: EditTarget): string =>
  'view' in target ? target.view.clientId : target.client.clientId;

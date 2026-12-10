export interface BrokerClientRepresentation {
  id: string;
  clientId: string;
  attributes?: Record<string, string | string[]>;
}

export interface IdentityProviderRepresentation {
  alias: string;
  providerId?: string;
  enabled?: boolean;
  config?: Record<string, string>;
  [key: string]: unknown;
}

export interface CoreClientSecretRotationClient {
  findBrokerClient(clientId: string): Promise<BrokerClientRepresentation | null>;
  getCoreIdentityProvider(): Promise<IdentityProviderRepresentation | null>;
  rotateBrokerSecret(clientUuid: string): Promise<void>;
  getBrokerSecret(clientUuid: string): Promise<string | null>;
  updateCoreIdentityProvider(idp: IdentityProviderRepresentation): Promise<void>;
  invalidateRotatedBrokerSecret(clientUuid: string): Promise<void>;
}

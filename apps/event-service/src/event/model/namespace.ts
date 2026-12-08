import { AdspId } from '@abgov/adsp-service-sdk';
import { ValidationService } from '@core-services/core-common';
import type { Namespace } from '../types';
import { EventDefinitionEntity } from './definition';

export class NamespaceEntity implements Namespace {
  public name: string;
  public definitions: { [name: string]: EventDefinitionEntity };

  constructor(public validationService: ValidationService, namespace: Namespace, public tenantId: AdspId = null) {
    // Fall back to the tenant of the configuration so that tenant namespaces can be told apart from core ones.
    this.tenantId = namespace.tenantId ?? tenantId;
    this.name = namespace.name;
    this.definitions = Object.entries(namespace.definitions || {}).reduce((defs, [name, definition]) => {
      const entity = new EventDefinitionEntity(this, { ...definition, name });
      try {
        // Try to set the schema of the definition, but don't register if the schema is invalid.
        validationService.setSchema(entity.getSchemaKey(), entity.payloadSchema || {});

        return {
          ...defs,
          [name]: entity,
        };
      } catch (err) {
        return defs;
      }
    }, {});
  }
}

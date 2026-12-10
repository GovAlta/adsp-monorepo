import { AdspId, isAllowedUser, UnauthorizedUserError, User } from '@abgov/adsp-service-sdk';
import { ConflictError, InvalidOperationError, Results, ValidationService } from '@core-services/core-common';
import { ConfigurationRepository } from '../repository';
import { ConfigurationServiceRoles, DirectoryServiceRoles, ExportServiceRoles } from '../roles';
import { ConfigurationRevision, Configuration, RevisionCriteria, ConfigurationDefinition } from '../types';
import type { Logger } from 'winston';

export interface CreateRevisionOptions<C> {
  /** The latest revision the caller saw. null means the caller expects no revision yet. */
  expectedRevision?: number | null;
  /** The lastUpdated time of the latest revision the caller saw. Detects an UPDATE or REPLACE of that revision. */
  expectedLastUpdated?: string;
  configuration?: C;
  setActive?: boolean;
}

/**
 * Represents an aggregate context for configuration revisions.
 *
 * @export
 * @class ServiceConfigurationEntity
 * @implements {Configuration<C>}
 * @template C
 */
export class ConfigurationEntity<C = Record<string, unknown>> implements Configuration<C> {
  // This is lazy loaded via getter function.
  private active?: ConfigurationRevision<C>;

  constructor(
    public namespace: string,
    public name: string,
    private logger: Logger,
    public repository: ConfigurationRepository,
    public validationService: ValidationService,
    public latest?: ConfigurationRevision<C>,
    public tenantId?: AdspId,
    public definition?: ConfigurationDefinition
  ) {
    if (!namespace || !name) {
      throw new InvalidOperationError('Configuration must have a namespace and name.');
    }

    if (namespace.includes(':') || name.includes(':')) {
      throw new InvalidOperationError(`Configuration and namespace and name cannot contain ':'.`);
    }

    try {
      validationService.setSchema(this.getSchemaKey(), definition?.configurationSchema || {});
      return;
    } catch {
      this.logger.warn(`JSON schema of ${namespace}:${name} is invalid. An empty JSON schema {} will be used.`);
    }

    /**
      Initialize the ConfigurationEntity with empty schema if schema is mis-configured or not provided.
    */
    try {
      validationService.setSchema(this.getSchemaKey(), {});
    } catch (err) {
      throw new InvalidOperationError(`Failed in adding empty schema {}: ${err.message}`);
    }
  }

  public canAccess(user: User): boolean {
    return isAllowedUser(
      user,
      this.tenantId,
      [
        ConfigurationServiceRoles.ConfiguredService,
        ConfigurationServiceRoles.ConfigurationAdmin,
        ConfigurationServiceRoles.Reader,
        DirectoryServiceRoles.ResourceResolver,
        ExportServiceRoles.ExportJob,
      ],
      true
    );
  }

  public canModify(user: User): boolean {
    return isAllowedUser(user, this.tenantId, ConfigurationServiceRoles.ConfigurationAdmin, true);
  }

  public canRegister(user: User): boolean {
    return isAllowedUser(user, this.tenantId, ConfigurationServiceRoles.ConfiguredService, true);
  }

  public mergeUpdate(update: Partial<C>): C {
    return Object.entries(update).reduce(
      (config, [key, value]) => {
        // If current value plus update value are both objects, then combine them with spread operator.
        if (
          typeof config[key] === 'object' &&
          typeof value === 'object' &&
          !Array.isArray(config[key]) &&
          !Array.isArray(value)
        ) {
          value = { ...config[key], ...value };
        } else if (
          typeof config[key] === 'object' &&
          typeof value[0] === 'string' &&
          Array.isArray(config[key]) &&
          Array.isArray(value)
        ) {
          value = [...config[key], ...value];
        } else if (typeof value[0] === 'object' && Array.isArray(config[key]) && Array.isArray(value)) {
          const data = JSON.parse(JSON.stringify(config[key]));
          const currentRecord = value[0];
          const foundSite = data.find((s) => s.url === currentRecord.url);
          const index = data.indexOf(foundSite);
          if (index !== -1) {
            data.splice(index, 1, currentRecord);
            value = data;
          } else {
            value = [...data, ...[currentRecord]];
          }
        }

        config[key] = value;
        return config;
      },
      { ...this.latest?.configuration }
    );
  }

  public async update(user: User, configuration: C): Promise<ConfigurationEntity<C>> {
    if (!this.canModify(user) && !this.canRegister(user)) {
      throw new UnauthorizedUserError('modify configuration', user);
    }

    if (!configuration) {
      throw new InvalidOperationError('Configuration must have a value.');
    }

    this.validationService.validate(
      `configuration '${this.namespace}:${this.name}'`,
      this.getSchemaKey(),
      configuration
    );

    const revision: ConfigurationRevision<C> = {
      revision: this.latest?.revision || 0,
      lastUpdated: new Date(),
      created: this.latest?.created || new Date(),
      configuration: configuration,
    };

    this.latest = await this.repository.saveRevision(this, revision);
    return this;
  }

  public async createRevision(user: User, options: CreateRevisionOptions<C> = {}): Promise<ConfigurationEntity<C>> {
    if (!this.canModify(user)) {
      throw new UnauthorizedUserError('modify configuration', user);
    }

    this.assertPrecondition(options);

    if (options.configuration) {
      this.validationService.validate(
        `configuration '${this.namespace}:${this.name}'`,
        this.getSchemaKey(),
        options.configuration
      );
    }

    const now = new Date();
    const newRevision: ConfigurationRevision<C> = {
      revision: this.latest ? this.latest.revision + 1 : 0,
      created: now,
      lastUpdated: now,
      configuration: options.configuration || this.latest?.configuration || ({} as C),
    };

    this.latest = await this.repository.createRevision(this, newRevision);
    if (options.setActive) {
      this.active = await this.repository.setActiveRevisionForward(this, this.latest.revision);
    }
    return this;
  }

  private assertPrecondition({ expectedRevision, expectedLastUpdated }: CreateRevisionOptions<C>): void {
    const key = `${this.namespace}:${this.name}`;
    if (expectedRevision === null && this.latest) {
      throw new ConflictError(`Configuration ${key} already has revision ${this.latest.revision}.`);
    }

    if (typeof expectedRevision === 'number' && expectedRevision !== this.latest?.revision) {
      throw new ConflictError(
        `Revision ${expectedRevision} is not the latest revision of ${key}. The latest revision is ${
          this.latest?.revision ?? 'none'
        }.`
      );
    }

    if (
      expectedLastUpdated !== undefined &&
      new Date(expectedLastUpdated).getTime() !== new Date(this.latest?.lastUpdated).getTime()
    ) {
      throw new ConflictError(`The latest revision of ${key} changed after ${expectedLastUpdated}.`);
    }
  }

  public async getRevisions(
    top = 10,
    after: string = null,
    criteria: RevisionCriteria = null
  ): Promise<Results<ConfigurationRevision<C>>> {
    return this.repository.getRevisions(this, top, after, criteria);
  }

  private getSchemaKey(): string {
    return `${this.namespace}:${this.name}`;
  }

  public async getActiveRevision(): Promise<ConfigurationRevision<C>> {
    if (!this.active) {
      this.active = await this.repository.getActiveRevision(this.namespace, this.name, this.tenantId);
    }
    return this.active;
  }

  public async setActiveRevision(
    user: User,
    active: number,
    { forwardOnly = false }: { forwardOnly?: boolean } = {}
  ): Promise<ConfigurationRevision<C>> {
    if (!this.canModify(user)) {
      throw new UnauthorizedUserError('modify configuration', user);
    }

    this.active = forwardOnly
      ? await this.repository.setActiveRevisionForward(this, active)
      : await this.repository.setActiveRevision(this, active);
    return this.active;
  }

  public async delete(user: User): Promise<boolean> {
    if (!this.canModify(user)) {
      throw new UnauthorizedUserError('delete configuration', user);
    }

    return await this.repository.delete(this);
  }
}

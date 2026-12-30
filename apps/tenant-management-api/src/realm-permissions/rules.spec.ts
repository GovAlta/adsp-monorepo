import type { Logger } from 'winston';
import { ADSP_CLI_CI_CLIENT_ID, ADSP_CLI_CI_CLIENT_SCOPE_MAPPINGS } from '../keycloak/configuration';
import { createRulesProvider, DEFAULT_RULES } from './rules';

describe('realm permissions rules', () => {
  const logger = { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() } as unknown as Logger;

  beforeEach(() => jest.clearAllMocks());

  it('uses the bundled defaults when the core configuration has no entry', async () => {
    const getRules = createRulesProvider({ logger, readCoreConfiguration: async () => ({}) });

    await expect(getRules()).resolves.toEqual(DEFAULT_RULES);
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('accepts the bundled defaults as a valid core configuration', async () => {
    const getRules = createRulesProvider({ logger, readCoreConfiguration: async () => DEFAULT_RULES });

    await expect(getRules()).resolves.toEqual(DEFAULT_RULES);
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('overrides keys one by one, merging the severity maps one level deep', async () => {
    const getRules = createRulesProvider({
      logger,
      readCoreConfiguration: async () => ({
        principalSeverity: { serviceAccount: 'warn' },
        allowedEmailDomains: ['alberta.ca'],
      }),
    });

    const rules = await getRules();

    expect(rules.principalSeverity).toEqual({ ...DEFAULT_RULES.principalSeverity, serviceAccount: 'warn' });
    expect(rules.allowedEmailDomains).toEqual(['alberta.ca']);
    expect(rules.roleSeverity).toEqual(DEFAULT_RULES.roleSeverity);
  });

  it('logs an error and uses the defaults when the stored rules are invalid', async () => {
    const getRules = createRulesProvider({
      logger,
      readCoreConfiguration: async () => ({ roleSeverity: { 'manage-users': 'critical' } }),
    });

    await expect(getRules()).resolves.toEqual(DEFAULT_RULES);
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('The rules are invalid'), expect.anything());
  });

  it('rejects unknown keys', async () => {
    const getRules = createRulesProvider({ logger, readCoreConfiguration: async () => ({ schedule: '0 1 * * *' }) });

    await expect(getRules()).resolves.toEqual(DEFAULT_RULES);
    expect(logger.error).toHaveBeenCalled();
  });

  it('logs an error and uses the defaults when the configuration cannot be read', async () => {
    const getRules = createRulesProvider({
      logger,
      readCoreConfiguration: async () => {
        throw new Error('configuration service unavailable');
      },
    });

    await expect(getRules()).resolves.toEqual(DEFAULT_RULES);
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('configuration service unavailable'),
      expect.anything(),
    );
  });

  it('allows adsp-cli-ci exactly the realm-management roles new realms grant it', () => {
    const granted = ADSP_CLI_CI_CLIENT_SCOPE_MAPPINGS.find(({ client }) => client === 'realm-management').roles;
    const allowed = DEFAULT_RULES.allowedServiceAccounts.find(({ clientId }) => clientId === ADSP_CLI_CI_CLIENT_ID);

    expect([...allowed.roles].sort()).toEqual([...granted].sort());
  });
});

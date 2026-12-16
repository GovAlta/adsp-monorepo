import { execFileSync } from 'child_process';
import * as path from 'path';
import { pathToFileURL } from 'url';
import { environment } from '../environments/environment';
import { createFormAdminAppPublicClientConfig, createFormAppPublicClientConfig } from './configuration';

const scriptUrl = pathToFileURL(
  path.resolve(__dirname, '../../../../tools/keycloak/backfill-form-app-clients.mjs'),
).href;

// The script is plain ESM run by node, so it's evaluated in a child process instead of through Jest's transform.
const evaluate = <T>(expression: string, context: Record<string, unknown> = {}): { value?: T; error?: string } =>
  JSON.parse(
    execFileSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `import * as script from '${scriptUrl}';
         const context = JSON.parse(process.env.CONTEXT);
         const run = () => ${expression};
         try { console.log(JSON.stringify({ value: run() })); }
         catch (err) { console.log(JSON.stringify({ error: err.message })); }`,
      ],
      { encoding: 'utf8', env: { ...process.env, CONTEXT: JSON.stringify(context) } },
    ),
  );

describe('backfill-form-app-clients', () => {
  const FORM_APP = 'urn:ads:platform:form-app';
  const FORM_ADMIN_APP = 'urn:ads:platform:form-admin-app';

  it('defines the same Form App client as a newly created realm', () => {
    const { id: _id, ...newRealmClient } = createFormAppPublicClientConfig('client-id');

    expect(evaluate('script.createFormAppClient(context.host)', { host: environment.FORM_APP_HOST }).value).toEqual(
      newRealmClient,
    );
  });

  it('defines the same Form Admin App client as a newly created realm', () => {
    const { id: _id, ...newRealmClient } = createFormAdminAppPublicClientConfig('client-id');

    expect(
      evaluate('script.createFormAdminAppClient(context.host)', { host: environment.FORM_ADMIN_APP_HOST }).value,
    ).toEqual(newRealmClient);
  });

  it('adds only the clients that are missing', () => {
    expect(evaluate('script.planRealm(context.existing)', { existing: [FORM_APP] }).value).toEqual({
      add: [FORM_ADMIN_APP],
      present: [FORM_APP],
    });
  });

  it('plans no write for a realm that has both clients', () => {
    expect(evaluate('script.planRealm(context.existing)', { existing: [FORM_APP, FORM_ADMIN_APP] }).value).toEqual({
      add: [],
      present: [FORM_APP, FORM_ADMIN_APP],
    });
  });

  it('describes the redirect URIs and web origins of a client, so a dry run shows the hosts', () => {
    expect(evaluate("script.describeClient(script.createFormAppClient('https://form.example.test'))").value).toBe(
      'urn:ads:platform:form-app: redirect URIs https://form.example.test/*, web origins https://form.example.test',
    );
  });

  describe('parseArgs', () => {
    const argv = [
      '--url',
      'https://access.adsp-dev.gov.ab.ca',
      '--client-id',
      'admin-client',
      '--client-secret',
      'not-a-secret',
      '--form-app-host',
      'https://form.adsp-dev.gov.ab.ca',
      '--form-admin-app-host',
      'https://form-admin.adsp-dev.gov.ab.ca/',
    ];
    const parse = (args: string[], env: Record<string, string> = {}) =>
      evaluate<Record<string, unknown>>('script.parseArgs(context.args, context.env)', { args, env });

    it('reads both hosts and defaults to a dry run', () => {
      expect(parse(argv).value).toMatchObject({
        apply: false,
        url: 'https://access.adsp-dev.gov.ab.ca',
        clientId: 'admin-client',
        formAppHost: 'https://form.adsp-dev.gov.ab.ca',
        formAdminAppHost: 'https://form-admin.adsp-dev.gov.ab.ca',
        realms: [],
        exclude: [],
      });
    });

    it.each([
      ['--form-app-host', 'https://form.adsp-dev.gov.ab.ca'],
      ['--form-admin-app-host', 'https://form-admin.adsp-dev.gov.ab.ca/'],
    ])('requires %s', (flag, value) => {
      const index = argv.indexOf(flag);
      const without = argv.filter((arg, i) => i !== index && !(arg === value && i === index + 1));

      expect(parse(without).error).toBe(`Argument ${flag} is required.`);
    });

    it.each([
      'form.adsp-dev.gov.ab.ca',
      'http://form.adsp-dev.gov.ab.ca',
      'https://form.adsp-dev.gov.ab.ca/osp',
      'https://*.gov.ab.ca',
    ])('rejects the host %s, which is not an https origin', (host) => {
      const args = [...argv];
      args[args.indexOf('--form-app-host') + 1] = host;

      expect(parse(args).error).toBe(
        'Argument --form-app-host must be an https origin with no path, such as https://form.adsp-uat.alberta.ca.',
      );
    });

    it('accepts an http host on localhost', () => {
      const args = [...argv];
      args[args.indexOf('--form-app-host') + 1] = 'http://localhost:4200';

      expect(parse(args).value).toMatchObject({ formAppHost: 'http://localhost:4200' });
    });

    it('reads the secret from KEYCLOAK_ADMIN_CLIENT_SECRET when --client-secret is not passed', () => {
      const without = argv.filter((arg) => arg !== '--client-secret' && arg !== 'not-a-secret');

      expect(parse(without, { KEYCLOAK_ADMIN_CLIENT_SECRET: 'from-env' }).value).toMatchObject({
        clientSecret: 'from-env',
      });
    });
  });
});

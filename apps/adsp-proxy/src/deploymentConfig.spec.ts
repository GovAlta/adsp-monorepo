import { POD_LABELS_PATH } from '@abgov/adsp-service-sdk';
import { existsSync, readdirSync, readFileSync } from 'fs';
import { basename, dirname, join, resolve } from 'path';
import { parse } from 'yaml';
import { HostTable } from './hostTable';

// Checks the deployment configuration in .openshift/ that the proxy depends on, so a wrong change fails in CI.
const WORKSPACE_ROOT = resolve(__dirname, '../../..');
const OPENSHIFT = join(WORKSPACE_ROOT, '.openshift');

interface TemplateObject {
  kind: string;
  metadata: { name: string };
  spec?: { selector?: Record<string, string> };
}

interface Template {
  parameters: { name: string; value?: string }[];
  objects: TemplateObject[];
}

function readEnvFile(path: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (trimmed && !trimmed.startsWith('#')) {
      const equals = trimmed.indexOf('=');
      values[trimmed.substring(0, equals)] = trimmed.substring(equals + 1);
    }
  }
  return values;
}

function readEnvFiles(app: string): { env: string; values: Record<string, string> }[] {
  return readdirSync(join(OPENSHIFT, 'environments'))
    .filter((env) => existsSync(join(OPENSHIFT, 'environments', env, `${app}.env`)))
    .map((env) => ({ env, values: readEnvFile(join(OPENSHIFT, 'environments', env, `${app}.env`)) }));
}

function readTemplate(app: string): Template {
  return parse(readFileSync(join(OPENSHIFT, 'managed', `${app}.yml`), 'utf8'));
}

// Returns why the template's <app>-direct Service could send proxied traffic to the wrong pods, or undefined.
function findDirectServiceProblem(app: string, template: Template): string | undefined {
  const appName = template.parameters.find(({ name }) => name === 'APP_NAME')?.value;
  if (appName !== app) {
    return `${app}: APP_NAME default is ${appName}`;
  }
  const direct = template.objects.find(
    ({ kind, metadata }) => kind === 'Service' && metadata.name.replace('${APP_NAME}', app) === `${app}-direct`,
  );
  if (!direct) {
    return `${app}: no ${app}-direct Service`;
  }
  const { app: selectedApp, component } = direct.spec?.selector || {};
  if (selectedApp !== '${APP_NAME}' || component !== 'api') {
    return `${app}: ${app}-direct selects app ${selectedApp}, component ${component}`;
  }
  return undefined;
}

interface ProbeContainer {
  livenessProbe?: { httpGet?: { path?: string } };
  readinessProbe?: { httpGet?: { path?: string } };
  envFrom?: Record<string, { name: string; optional?: boolean }>[];
  env?: { name: string; value?: string }[];
  ports?: { containerPort: number; name?: string }[];
}

function readProxyContainer(): ProbeContainer {
  const deployment = readTemplate('adsp-proxy').objects.find(({ kind }) => kind === 'Deployment') as unknown as {
    spec: { template: { spec: { containers: ProbeContainer[] } } };
  };
  return deployment.spec.template.spec.containers[0];
}

// Returns why setting SERVICE_TARGET=adsp-proxy would not send the service's traffic to the proxy, or undefined.
function findServiceSwapProblem(app: string, template: Template): string | undefined {
  const target = template.parameters.find(({ name }) => name === 'SERVICE_TARGET')?.value;
  if (target !== app) {
    return `${app}: SERVICE_TARGET default is ${target}`;
  }
  const service = template.objects.find(({ kind, metadata }) => kind === 'Service' && metadata.name === '${APP_NAME}');
  const { selector, ports } = (service?.spec || {}) as {
    selector?: Record<string, string>;
    ports?: { targetPort: number | string }[];
  };
  if (selector?.app !== '${SERVICE_TARGET}' || selector?.component !== 'api') {
    return `${app}: ${app} selects app ${selector?.app}, component ${selector?.component}`;
  }
  // A Service that selects the proxy pods sends traffic to the proxy port, by number or by name.
  const proxyPorts = readProxyContainer().ports.flatMap(({ containerPort, name }) => [containerPort, name]);
  if (ports?.some(({ targetPort }) => !proxyPorts.includes(targetPort))) {
    return `${app}: ${app} sends traffic to port ${ports.map(({ targetPort }) => targetPort).join(', ')}`;
  }
  return undefined;
}

interface PodTemplate {
  metadata: { labels?: Record<string, string> };
  spec: {
    containers: { volumeMounts?: { name: string; mountPath: string }[] }[];
    volumes?: { name: string; downwardAPI?: { items: { path: string; fieldRef?: { fieldPath: string } }[] } }[];
  };
}

function readPodTemplates(template: Template): { name: string; pod: PodTemplate }[] {
  return template.objects
    .filter(({ kind }) => kind === 'Deployment')
    .map((object) => ({
      name: object.metadata.name,
      pod: (object as unknown as { spec: { template: PodTemplate } }).spec.template,
    }));
}

// Returns the Deployments whose pods can be locked but cannot read their lock label, so they never trust the marker.
function findPodLabelsProblems(template: Template): string[] {
  return readPodTemplates(template)
    .filter(({ pod }) => pod.metadata.labels?.['adsp-proxy-lock'])
    .filter(({ pod }) => {
      const volume = pod.spec.volumes?.find(({ downwardAPI }) =>
        downwardAPI?.items.some(
          ({ path, fieldRef }) => path === basename(POD_LABELS_PATH) && fieldRef?.fieldPath === 'metadata.labels',
        ),
      );
      return !pod.spec.containers[0].volumeMounts?.some(
        ({ name, mountPath }) => name === volume?.name && mountPath === dirname(POD_LABELS_PATH),
      );
    })
    .map(({ name }) => name);
}

// Returns the environment files that lock the pods while the Service still sends traffic to them directly.
function findInvalidProxyStates(files: { env: string; values: Record<string, string> }[]): string[] {
  return files
    .filter(({ values }) => values.PROXY_LOCK === 'on' && values.SERVICE_TARGET !== 'adsp-proxy')
    .map(({ env }) => env);
}

describe('deployment configuration', () => {
  const upstreamApps = readEnvFiles('adsp-proxy').flatMap(({ env, values }) => {
    const entries: { upstream: string }[] = JSON.parse(values.HOST_TABLE);
    return entries.map(({ upstream }) => ({ env, app: new URL(upstream).hostname.replace(/-direct$/, '') }));
  });

  it('has a host table that the proxy accepts in every environment file', () => {
    const files = readEnvFiles('adsp-proxy');

    expect(files.map(({ env }) => env).sort()).toEqual(['dev', 'uat']);
    for (const { values } of files) {
      expect(HostTable.parse(values.HOST_TABLE).size).toBeGreaterThan(0);
    }
  });

  it("sends each upstream to a -direct Service that selects the service's own API pods", () => {
    const problems = upstreamApps.map(({ app }) => findDirectServiceProblem(app, readTemplate(app))).filter((p) => p);

    expect(problems).toEqual([]);
  });

  it("lets SERVICE_TARGET send each upstream's Service to the proxy port", () => {
    const apps = [...new Set(upstreamApps.map(({ app }) => app))];

    expect(apps.map((app) => findServiceSwapProblem(app, readTemplate(app))).filter((p) => p)).toEqual([]);
  });

  it('reports a Service that sends traffic to a port the proxy does not listen on', () => {
    const template = readTemplate('file-service');
    const service = template.objects.find(
      ({ kind, metadata }) => kind === 'Service' && metadata.name === '${APP_NAME}',
    );
    (service.spec as { ports: { targetPort: number }[] }).ports[0].targetPort = 3352;

    expect(findServiceSwapProblem('file-service', template)).toBe(
      'file-service: file-service sends traffic to port 3352',
    );
  });

  it('reports a -direct Service that selects the proxy target', () => {
    const template = readTemplate('file-service');
    const swapped: Template = {
      ...template,
      objects: template.objects.map((object) =>
        object.metadata.name === '${APP_NAME}-direct'
          ? { ...object, spec: { ...object.spec, selector: { app: '${SERVICE_TARGET}', component: 'api' } } }
          : object,
      ),
    };

    expect(findDirectServiceProblem('file-service', swapped)).toBe(
      'file-service: file-service-direct selects app ${SERVICE_TARGET}, component api',
    );
  });

  it('never locks the pods of a service whose Service does not point at the proxy', () => {
    const apps = [...new Set(upstreamApps.map(({ app }) => app))];

    expect(apps.flatMap((app) => findInvalidProxyStates(readEnvFiles(app)))).toEqual([]);
  });

  it('reports an environment that locks the pods without the proxy target', () => {
    expect(
      findInvalidProxyStates([
        { env: 'dev', values: { PROXY_LOCK: 'on' } },
        { env: 'uat', values: { PROXY_LOCK: 'on', SERVICE_TARGET: 'adsp-proxy' } },
        { env: 'test', values: { SERVICE_TARGET: 'adsp-proxy' } },
      ]),
    ).toEqual(['dev']);
  });

  it('lets every lockable pod read its labels at the path the SDK reads', () => {
    const problems = readdirSync(join(OPENSHIFT, 'managed'))
      .filter((file) => file.endsWith('.yml'))
      .flatMap((file) => findPodLabelsProblems(readTemplate(file.replace(/\.yml$/, ''))));

    expect(problems).toEqual([]);
  });

  it('reports a lockable pod without the pod labels volume', () => {
    const template = readTemplate('file-service');
    for (const { pod } of readPodTemplates(template)) {
      delete pod.spec.volumes;
    }

    expect(findPodLabelsProblems(template)).toEqual(['${APP_NAME}']);
  });

  it('probes liveness on /live and readiness on /health', () => {
    const container = readProxyContainer();

    expect(container.livenessProbe?.httpGet?.path).toBe('/live');
    expect(container.readinessProbe?.httpGet?.path).toBe('/health');
  });

  it('reads its service account settings from the adsp-proxy ConfigMap and Secret', () => {
    const container = readProxyContainer();

    expect(container.envFrom).toEqual(
      expect.arrayContaining([
        { configMapRef: { name: '${APP_NAME}', optional: true } },
        { configMapRef: { name: 'directory-overrides' } },
        { secretRef: { name: '${APP_NAME}', optional: true } },
      ]),
    );
  });

  it('sets a known authorization mode in every environment file', () => {
    const files = readEnvFiles('adsp-proxy');

    for (const { values } of files) {
      expect(['off', 'observe', 'on']).toContain(values.AUTHORIZATION_MODE);
    }
    expect(files.find(({ env }) => env === 'dev').values.AUTHORIZATION_MODE).toBe('on');
  });

  it('passes the authorization mode to the container', () => {
    const template = readTemplate('adsp-proxy');

    expect(template.parameters.find(({ name }) => name === 'AUTHORIZATION_MODE')?.value).toBe('off');
    expect(readProxyContainer().env).toContainEqual({ name: 'AUTHORIZATION_MODE', value: '${AUTHORIZATION_MODE}' });
  });

  it('lets only the proxy API pods and kubelet probes reach locked pods, on the API port only', () => {
    const policy = parse(readFileSync(join(OPENSHIFT, 'network', 'adsp-proxy-lock.yml'), 'utf8'));

    expect(policy.spec.podSelector).toEqual({ matchLabels: { 'adsp-proxy-lock': 'on' } });
    expect(policy.spec.policyTypes).toEqual(['Ingress']);
    expect(policy.spec.ingress.map(({ from }) => from)).toEqual([
      [{ podSelector: { matchLabels: { app: 'adsp-proxy', component: 'api' } } }],
      [{ namespaceSelector: { matchLabels: { 'policy-group.network.openshift.io/host-network': '' } } }],
    ]);
    for (const rule of policy.spec.ingress) {
      expect(rule.ports).toEqual([{ port: 3333, protocol: 'TCP' }]);
    }
  });
});

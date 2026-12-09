/**
 * Returned in the initialize result. Covers only what no single tool description can: which tool answers which
 * kind of question, which tools need a login, and how fresh the bundled content is. Keep it short and never restate
 * a tool description (server.spec.ts checks this); clients may truncate or ignore instructions.
 */
const TOOL_CHOICE = [
  'Use this server to build services and apps on ADSP (Alberta Digital Service Platform). Pick the tool by the question:',
  '- Before designing or building any capability of an ADSP app, call find_adsp_services with the need. If a result',
  '  has ask set, put its fitQuestions to the user rather than picking a service yourself. noMatch: no service fits.',
  '- Platform concepts or how-tos: search_adsp_docs, then read_adsp_doc. Browse services/ with list_adsp_docs.',
  '- Writing a Node service: get_platform_quickstart first, then search_sdk_reference. A browser app: get_app_quickstart.',
  '- REST APIs: search_service_endpoints, then read_service_endpoint. A 401, 403 or other ADSP error: diagnose_adsp_error.',
  "- Where a platform service or API is deployed in the user's environment: resolve_service_url. It needs no sign-in.",
];

const CONTENT_FRESHNESS = [
  'Results may carry next.suggested_calls (a tool and its arguments, to call as given) and related (paths and names).',
  'Bundled content can lag the platform; get_adsp_mcp_server_info says when it was built. Say so if a detail may be stale.',
];

/** Over stdio, where the live tools use the local `adsp-cli` login. */
export const STDIO_INSTRUCTIONS = [
  ...TOOL_CHOICE,
  '- Roles a service account needs, or the configuration a platform service accepts from yours: list_service_roles,',
  '  get_service_configuration_schema; the user must run `npx @abgov/adsp-cli login` first. They, resolve_service_url',
  '  and the url in read_service_endpoint reach the live platform; every other tool answers offline from bundled content.',
  ...CONTENT_FRESHNESS,
].join('\n');

/** Over HTTP, where the user signs in through their AI client and the server signs them in to ADSP itself. */
export const HTTP_INSTRUCTIONS = [
  ...TOOL_CHOICE,
  '- Which tenants the user administers: list_my_tenants, for work in an existing tenant. The user signs in to ADSP in',
  '  the browser, and later has to sign in again through their AI client. For a new tenant, call create_tenant directly;',
  '  the user approves it there. list_service_roles and get_service_configuration_schema also take a tenant from it.',
  ...CONTENT_FRESHNESS,
].join('\n');

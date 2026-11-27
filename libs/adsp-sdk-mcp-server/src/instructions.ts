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
];

const CONTENT_FRESHNESS = [
  'Results may carry next.suggested_calls (a tool and its arguments, to call as given) and related (paths and names).',
  'Bundled content can lag the platform. get_adsp_mcp_server_info says when and from which commit it was built;',
  'mention that when a detail may be out of date.',
];

/** Over stdio, where the live tools use the local `adsp-cli` login. */
export const STDIO_INSTRUCTIONS = [
  ...TOOL_CHOICE,
  '- Roles a service account needs, or the configuration a platform service accepts from yours: list_service_roles,',
  '  get_service_configuration_schema. Only these two reach the live platform; the user must run',
  '  `npx @abgov/adsp-cli login` first. Every other tool answers offline from content bundled at build time.',
  ...CONTENT_FRESHNESS,
].join('\n');

/** Over HTTP, where the user signs in through their AI client and the server signs them in to ADSP itself. */
export const HTTP_INSTRUCTIONS = [
  ...TOOL_CHOICE,
  '- Which ADSP tenants the user administers: list_my_tenants. Call it first when the work is for a tenant. The',
  '  first call asks the user to sign in to ADSP in the browser, usually one click; when a sign-in expires, they',
  '  sign in again through their AI client. list_service_roles and get_service_configuration_schema need a tenant',
  "  sign-in, which this hosted server doesn't offer yet. Every other tool answers offline from bundled content.",
  ...CONTENT_FRESHNESS,
].join('\n');

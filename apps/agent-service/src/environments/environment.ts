import * as dotenv from 'dotenv';
import * as envalid from 'envalid';
import * as util from 'util';

dotenv.config();

const reasoningEffortChoices = ['', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;

export const environment = envalid.cleanEnv(
  process.env,
  {
    KEYCLOAK_ROOT_URL: envalid.str({ default: 'http://localhost:8080' }),
    DIRECTORY_URL: envalid.str({ default: 'http://localhost:3331' }),
    CLIENT_ID: envalid.str({ default: 'urn:ads:platform:agent-service' }),
    CLIENT_SECRET: envalid.str(),
    MODEL: envalid.str({ default: 'github-models/openai/gpt-4.1' }),
    MODEL_URL: envalid.str(),
    MODEL_API_KEY: envalid.str(),
    // Comma-separated model IDs on MODEL_URL to call without streaming; their whole reply is then sent as a stream.
    MODELS_WITHOUT_STREAMING: envalid.str({ default: '' }),
    // Comma-separated model IDs on MODEL_URL that cannot read images; images are replaced with a note saying so.
    MODELS_WITHOUT_IMAGES: envalid.str({ default: '' }),
    // Comma-separated model IDs on MODEL_URL that cannot call tools; agents with tools, sub-agents or a workspace use MODEL.
    MODELS_WITHOUT_TOOLS: envalid.str({ default: '' }),
    // Retries of a model call whose connection fails or that gets a 502 or 503 before any reply.
    MODEL_CONNECTION_RETRIES: envalid.num({ default: 2 }),
    // How long a live reply waits for room on the model key before ending with the "AI service busy" message, when
    // the user can queue it instead. Form AI builds wait longer (RATE_LIMIT_MAX_WAIT_MS).
    AGENT_LIVE_WAIT_MAX_MS: envalid.num({ default: 120000 }),
    DB_HOST: envalid.str({ default: '' }),
    DB_PORT: envalid.num({ default: 5432 }),
    DB_NAME: envalid.str({ default: 'postgres' }),
    DB_USER: envalid.str({ default: 'postgres' }),
    DB_PASSWORD: envalid.str({ default: 'guest' }),
    DB_TLS: envalid.bool({ default: false }),
    AGENT_WORKSPACE_PROVIDER: envalid.str({ default: 'agentfs' }),
    AGENT_WORKSPACE_ROOT: envalid.str({ default: '.agent-workspaces' }),
    AGENT_THREAD_TTL_MINUTES: envalid.num({ default: 30 }),
    AGENT_TOKEN_EXPIRY_THRESHOLD_MS: envalid.num({ default: 30000 }),
    AGENT_LAST_MESSAGES: envalid.num({ default: 20 }),
    AGENT_OBSERVATIONAL_MEMORY: envalid.bool({ default: true }),
    // Unobserved message tokens at which observational memory summarises older messages (Mastra's default).
    AGENT_OM_MESSAGE_TOKENS: envalid.num({ default: 30000 }),
    // Observation tokens at which observational memory condenses its notes (Mastra's default).
    AGENT_OM_OBSERVATION_TOKENS: envalid.num({ default: 40000 }),
    // Context window of the configured model, used to show users how much of it a conversation takes up.
    AGENT_MODEL_CONTEXT_TOKENS: envalid.num({ default: 256000 }),
    AGENT_THREAD_CLEANUP_CRON: envalid.str({ default: '0 * * * *' }),
    AGENT_THREAD_CLEANUP_BATCH_SIZE: envalid.num({ default: 100 }),
    AGENT_JSON_BODY_LIMIT: envalid.str({ default: '50mb' }),
    AGENT_SOCKET_MAX_BUFFER_SIZE: envalid.num({ default: 50 * 1024 * 1024 }),
    AGENT_MAX_FILE_SIZE_BYTES: envalid.num({ default: 50 * 1024 * 1024 }),
    AGENT_MAX_TARBALL_SIZE_BYTES: envalid.num({ default: 500 * 1024 * 1024 }),
    AGENT_REQUEST_TIMEOUT_MS: envalid.num({ default: 240000 }),
    // Tool calls the chat agent may make in one turn. The plan's own cap is MAX_PLAN_STEPS in llm/planner.ts.
    AGENT_FORM_GENERATION_MAX_STEPS: envalid.num({ default: 12 }),
    // Generation is a long multi-call job, so it replaces AGENT_REQUEST_TIMEOUT_MS for this agent only.
    AGENT_FORM_GENERATION_TIMEOUT_MS: envalid.num({ default: 900000 }),
    // Overrides MODEL for every generation call: chat agent, planner and step builder.
    AGENT_FORM_GENERATION_MODEL: envalid.str({ default: '' }),
    // Narrows the above to step building, which is mechanical enough to run on a smaller model than planning.
    AGENT_FORM_GENERATION_STEP_MODEL: envalid.str({ default: '' }),
    // Effort for the chat agent, and the fallback for the two role overrides below.
    AGENT_FORM_GENERATION_REASONING_EFFORT: envalid.str({ default: '', choices: reasoningEffortChoices }),
    // Planning is one judgement-heavy call; step building is many mechanical ones and sets the wall clock.
    AGENT_FORM_GENERATION_PLANNER_REASONING_EFFORT: envalid.str({ default: '', choices: reasoningEffortChoices }),
    AGENT_FORM_GENERATION_STEP_REASONING_EFFORT: envalid.str({ default: '', choices: reasoningEffortChoices }),
    // The Access Service agent keeps a short history without observational memory: its tool results are shown as
    // cards, and observational memory's background summaries cost more tokens than they save for short chats.
    AGENT_ACCESS_LAST_MESSAGES: envalid.num({ default: 8 }),
    AGENT_ACCESS_MAX_OUTPUT_TOKENS: envalid.num({ default: 1000 }),
    // Context tokens at which the Access Service agent suggests starting a new chat; 0 turns the suggestion off.
    AGENT_ACCESS_LONG_CONVERSATION_TOKENS: envalid.num({ default: 6000 }),
    // The notification email template agent also keeps a short history without observational memory: the editor
    // sends the current template with every message, so earlier proposals are not needed to continue.
    AGENT_NOTIFICATION_LAST_MESSAGES: envalid.num({ default: 8 }),
    // A reply can carry a whole email body in its tool call, so the limit is higher than the Access agent's.
    AGENT_NOTIFICATION_MAX_OUTPUT_TOKENS: envalid.num({ default: 6000 }),
    // The PDF template agent gets the saved template with every message, so it keeps a short history without
    // observational memory; earlier copies of the template would only repeat it.
    AGENT_PDF_LAST_MESSAGES: envalid.num({ default: 8 }),
    // A save writes whole template fields, so the limit leaves room for a long template.
    AGENT_PDF_MAX_OUTPUT_TOKENS: envalid.num({ default: 10000 }),
    // Token budget for the model key shared by every agent; 0 turns a limit off. Each pod enforces its own budget,
    // so with several pods set these to the key's limit divided by the number of pods.
    AGENT_TOKEN_LIMIT_PER_MINUTE: envalid.num({ default: 0 }),
    AGENT_TOKEN_LIMIT_PER_5_MINUTES: envalid.num({ default: 0 }),
    // Share of the budget each agent may use, for example "AccessServiceAgent=0.3,formGenerationAgent=0.5".
    AGENT_TOKEN_AGENT_SHARES: envalid.str({ default: '' }),
    AGENT_USER_TOKEN_LIMIT_PER_MINUTE: envalid.num({ default: 0 }),
    // Share of a budget at which a warning is logged.
    AGENT_TOKEN_WARN_RATIO: envalid.num({ default: 0.7 }),
    // Tenants whose tenant admins may watch the model key's usage, by name; core realm users always may.
    AGENT_KEY_USAGE_TENANTS: envalid.str({ default: 'platform,autotest' }),
    // The model key's own five-minute limit, shown against its usage; 0 uses the budget limit above. They differ when
    // several pods split the key's limit between them.
    AGENT_KEY_TOKEN_LIMIT_PER_5_MINUTES: envalid.num({ default: 0 }),
    // Days of model key usage kept in the database, and when older usage is removed.
    AGENT_USAGE_RETENTION_DAYS: envalid.num({ default: 30 }),
    AGENT_USAGE_PRUNE_CRON: envalid.str({ default: '15 3 * * *' }),
    // Big requests wait in a queue in the database and run in the background; off without a database.
    AGENT_QUEUE_ENABLED: envalid.bool({ default: true }),
    // Time zone of the quiet hours.
    AGENT_QUEUE_TIME_ZONE: envalid.str({ default: 'America/Edmonton' }),
    // Defaults of the settings the platform team can change on the Queue tab.
    AGENT_QUEUE_QUIET_START: envalid.str({ default: '19:00' }),
    AGENT_QUEUE_QUIET_END: envalid.str({ default: '07:00' }),
    AGENT_QUEUE_AUTO_TOKENS: envalid.num({ default: 25000 }),
    AGENT_QUEUE_AUTO_PAGES: envalid.num({ default: 4 }),
    AGENT_QUEUE_AUTO_CHARACTERS: envalid.num({ default: 8000 }),
    AGENT_QUEUE_DAY_SHARE: envalid.num({ default: 0.3 }),
    AGENT_QUEUE_QUIET_SHARE: envalid.num({ default: 0.9 }),
    AGENT_QUEUE_MAX_WAITING_PER_USER: envalid.num({ default: 5 }),
    AGENT_QUEUE_RETENTION_DAYS: envalid.num({ default: 14 }),
    // How often the worker looks for work, how long its hold on a running job lasts without a heartbeat, and how often
    // it renews the hold. A job whose worker stops renewing goes back in line once the hold lapses.
    AGENT_QUEUE_POLL_MS: envalid.num({ default: 5000 }),
    AGENT_QUEUE_LEASE_MS: envalid.num({ default: 120000 }),
    AGENT_QUEUE_HEARTBEAT_MS: envalid.num({ default: 20000 }),
    // Tries before a job that keeps failing, or keeps losing its worker, is marked failed.
    AGENT_QUEUE_MAX_ATTEMPTS: envalid.num({ default: 3 }),
    // Jobs running at once across all pods.
    AGENT_QUEUE_MAX_RUNNING: envalid.num({ default: 1 }),
    // A background run is paced to the key's spare room, so it gets longer than a live reply.
    AGENT_QUEUE_JOB_TIMEOUT_MS: envalid.num({ default: 2 * 60 * 60 * 1000 }),
    // Chats about a form or template are kept this long so users can pick them up again; other chats keep
    // AGENT_THREAD_TTL_MINUTES.
    AGENT_TARGET_THREAD_TTL_DAYS: envalid.num({ default: 14 }),
    // Address of the tenant admin app, for links in "request finished" emails; left out of emails when not set.
    AGENT_ADMIN_APP_URL: envalid.str({ default: '' }),
    AGENT_MCP_SERVER_CREDENTIALS_FILE: envalid.str({ default: '/var/run/secrets/adsp/mcp/mcp-servers.json' }),
    AGENT_WORKSPACE_INIT_RETRY_ATTEMPTS: envalid.num({ default: 5 }),
    AGENT_WORKSPACE_INIT_RETRY_DELAY_MS: envalid.num({ default: 50 }),
    OTEL_EXPORTER_OTLP_ENDPOINT: envalid.str({ default: '' }),
    LOG_LEVEL: envalid.str({ default: 'debug' }),
    PORT: envalid.num({ default: 3380 }),
    TRUSTED_PROXY: envalid.str({ default: 'uniquelocal' }),
    // Unset follows AUDIT_ENABLED; false turns audit recording off for this service.
    AGENT_AUDIT_ENABLED: envalid.bool({ default: undefined }),
  },
  {
    reporter: ({ errors }) => {
      if (Object.keys(errors).length !== 0) {
        console.error(`Invalid env vars: ${util.inspect(errors)}`);
      }
    },
  },
);

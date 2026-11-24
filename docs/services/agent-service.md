---
layout: page
title: Agent service
parent: Services
---

# Agent service

Agent service provides AI-powered agents that can assist users with various tasks. The service supports configurable agents with custom instructions, tools, and role-based access control. Agents can be accessed via REST API or WebSocket for real-time streaming interactions.

## Client roles

client `urn:ads:platform:agent-service`

| name       | description                                                                                              |
| :--------- | :------------------------------------------------------------------------------------------------------- |
| agent-user | Role for users with access to agents. Included in tenant admin role.                                     |
| agent-tool | Agent tool role assigned to agent service service account. Used to grant resource access to agent tools. |

Access to agents is checked in two places:

- **socket.io connections** require the `urn:ads:platform:agent-service:agent-user` role in the tenant. Connections without it are disconnected.
- **Each agent** can be configured with `userRoles`. When it has any, the user needs at least one of them in the tenant to message the agent or delete its threads, over REST or socket.io. Agents without `userRoles` are open to any authenticated user of the REST API.

The REST API itself only requires an authenticated user: listing agents, reading an agent, and `GET /access/scope` need no role, and the REST message and thread endpoints check only the agent's `userRoles`.

The service also registers the `agent-attachments` file type for files users attach to messages. Users with `agent-user` can upload them, and only the agent service account (`agent-tool`) can read them. They are deleted after 7 days.

## Tenancy

Agents, threads, and workspaces are scoped to a tenant.

- **Tenant users and service accounts** always act on the tenant of their token. Any `tenantId` query parameter, and the socket.io namespace, are ignored.
- **Core (platform) users** act on the tenant in the `tenantId` query parameter (for example, `?tenantId=urn:ads:platform:tenant-service:v2:/tenants/{id}`). Without it they only see the platform agents. A `tenantId` that is not an ADSP ID responds `400`. Core users have no tenant roles, so they can only use agents without `userRoles`, and they can't chat over socket.io; they can watch the [model key usage](#model-key-usage).
- **Platform and tenant agents** are combined. The platform provides core agents (for example, `formGenerationAgent`) to every tenant, and tenants add their own in their `platform:agent-service` configuration. A platform agent replaces a tenant agent with the same ID, so give tenant agents distinct IDs.
- **Threads** belong to the user and tenant that created them. Deleting another user's thread, or a thread from another tenant, responds `{ "deleted": false }` rather than an error, so callers can't tell whether it exists.
- **Queued requests** belong to the user and tenant that queued them; tenant admins (the tenant service's `tenant-admin`) can see and act on everyone's in their tenant. The queue itself, its line and settings, is shared by every tenant, because they all use one model key; only the platform team (the same people who can see the [model key usage](#model-key-usage)) can see or change it.

## API overview

REST endpoints are under `https://agent-service.adsp.alberta.ca/agent/v1` and require a bearer token. See the [API documentation](https://api.adsp.alberta.ca) for request and response schemas.

| Area         | Endpoints                                     | Required role                                                                                                                               |
| :----------- | :-------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------ |
| Access scope | `GET /access/scope`                           | Any authenticated user                                                                                                                      |
| Agents       | `GET /agents`, `GET /agents/{agentId}`        | Any authenticated user                                                                                                                      |
| Messages     | `POST /agents/{agentId}`                      | Any authenticated user, or one of the agent's `userRoles` when it has any                                                                   |
| Threads      | `DELETE /agents/{agentId}/threads/{threadId}` | Any authenticated user, or one of the agent's `userRoles` when it has any                                                                   |
| Chats        | `GET /agents/{agentId}/threads`, `GET /agents/{agentId}/threads/{threadId}/messages` | The user's own chats; any authenticated user, or one of the agent's `userRoles` when it has any                          |
| Request size | `POST /agents/{agentId}/size`                 | Any authenticated user                                                                                                                      |
| AI requests  | `GET /jobs`, `GET /jobs/summary`, `PUT /jobs/preferences`, `GET /jobs/{jobId}`, `POST /jobs/{jobId}`, `GET /jobs/{jobId}/messages` | The user's own requests; the tenant service's `tenant-admin` for everyone's in the tenant (see [Request queue](#request-queue)) |
| Queue        | `GET /queue`, `PUT /queue/settings`, `POST /queue/jobs/{jobId}` | The platform team: the same users as key usage                                                                            |
| Key usage    | `GET /usage`                                  | Core users, or the tenant service's `tenant-admin` in a tenant named in `AGENT_KEY_USAGE_TENANTS` (see [Model key usage](#model-key-usage)) |

`POST /agents/{agentId}` responds with the complete reply and starts a new thread for every request. Streaming replies, multi-turn conversations, and workspaces are only available over [socket.io](#socketio-interface). socket.io isn't a REST transport, so it isn't in the API documentation; its events are described below.

Agents are configured through the [configuration service](configuration-service.md); there are no agent-service endpoints for changing them.

## Concepts

### Agent

An agent is an AI assistant configured with specific instructions, tools, and optional access to other agents. Agents are configured in the [configuration service](configuration-service.md) under the `platform:agent-service` namespace and name. The service reloads agents when their configuration changes.

Each agent configuration includes:

- **name**: Display name for the agent
- **description**: Optional description of the agent's purpose
- **instructions**: System prompt that defines the agent's behavior
- **outputSchema**: Optional JSON Schema object that defines the structure of the agent's response. When configured, the agent will return structured output matching this schema alongside text responses.
- **userRoles**: Optional array of roles required to use the agent
- **agents**: Optional array of other agent IDs this agent can delegate to
- **tools**: Optional array of tools available to the agent
- **mcp**: Optional MCP server configuration that adds tools from external MCP servers. You can optionally limit access with `capabilities` per server.
- **maxSteps**: Optional maximum number of steps (model calls, including tool calls) in one reply.
- **timeoutMs**: Optional time limit for one request, in milliseconds.

### Tools

Tools extend agent capabilities by allowing them to perform specific actions. The service provides built-in tools and supports custom API request tools.

Built-in tools include:

- `schemaDefinitionTool`: Retrieves JSON schema definitions
- `formConfigurationRetrievalTool` and `formConfigurationUpdateTool`: Retrieve and update form configurations
- `pdfConfigurationRetrievalTool` and `pdfConfigurationUpdateTool`: Retrieve and update PDF templates
- `formDataRetrievalTool` and `formDataUpdateTool`: Retrieve and update form data
- `fileDownloadTool`, `fileCopyTool`, and `documentExtractTool`: Download, copy, and extract text from files in the file service
- `dataRegisterListTool`, `dataRegisterGetTool`, `dataRegisterCreateTool`, and `dataRegisterUpdateTool`: Manage data registers
- `emailNotificationGenerateTool`: Proposes notification email template changes and saves them to the notification type
- `searchAdspDocsTool`, `readAdspDocTool`, and `searchAdspSdkReferenceTool`: Search the ADSP documentation and SDK reference

Custom API tools can be configured to call external APIs on behalf of the agent.

### Threads

Conversations with agents are organized into threads. Each thread maintains context across multiple messages, allowing for coherent multi-turn conversations. Thread IDs can be provided by the client or generated automatically.

A thread's context belongs only to that thread, so a client can start a fresh conversation by sending messages with a new thread ID. Threads expire after a period of inactivity (`AGENT_THREAD_TTL_MINUTES`, 30 minutes by default) and are then deleted; a user can also delete one of their own threads right away (see [Delete a thread](#delete-a-thread)).

A chat with Form AI, the PDF template agent or the email template agent about a particular form definition, PDF template or email template is kept for `AGENT_TARGET_THREAD_TTL_DAYS` (14 by default) after its last message, so the user can pick it up again: `GET /agents/{agentId}/threads?targetId=` lists the user's own chats about it, newest first, and `GET /agents/{agentId}/threads/{threadId}/messages` reads one back. A thread's expiry is never brought forward, so a queued request's chat lasts as long as the request.

Threads only carry context across messages sent over socket.io. Each REST `POST /agents/{agentId}` request uses a new thread.

### Workspaces

Some agents, such as the builder agents, work on files in a workspace that belongs to the thread. A client initializes the workspace from a file service tarball, can read and update its files, and receives `workspace-change` events when the agent changes them. Workspaces are deleted with their thread.

### Structured Output

Agents can be configured with a JSON Schema that defines the structure of their output. When an agent has an `outputSchema` defined, it will return both text responses and structured JSON objects matching that schema. This is useful for extracting machine-readable data from agent responses, such as:

- Parsing form data
- Extracting entities or classifications
- Standardized API responses
- Validating response format

The agent will attempt to return data matching the schema; if schema validation fails, the agent will fall back to text-only responses with a warning in the conversation logs.

### socket.io interface

Clients connect with [socket.io](https://socket.io) to stream replies and hold multi-turn conversations.

- **Connect** to `https://agent-service.adsp.alberta.ca/<tenant name>` (or the default namespace `/`) with the access token in `auth.token`. The user needs the `agent-user` role in the tenant. The tenant of a tenant user's token is used whatever the namespace.
- **Wait for ready**: once agent configuration is loaded, the service sends a `message` event (`Connected as user ... for tenant ...`). Send messages after it arrives.
- **Token expiry**: shortly before the token expires the service sends `session-expired` (`{ code: 'USER_TOKEN_EXPIRED' }`) and disconnects, after any reply in progress is sent. Reconnect with a new token.
- **Errors** in handling an event, such as an unknown agent or invalid payload, are sent as an `error` event with a message string.

Events the client sends:

| Event              | Payload                                                                                                                              | Service responds with                                                |
| :----------------- | :----------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------- |
| `message`          | `{ agent, threadId?, messageId?, content, context?, rawChunks?, queue?, jobId? }`. `content` is a string or an array of text, image, and file parts. `queue` (`soon` or `tonight`) sends the message to the [request queue](#request-queue) whatever its size; `jobId` makes it a follow-up about a request in review. | `stream` events, then `conversation-status`; a queued message gets one `stream` event with a `queued` chunk |
| `workspace-init`   | `{ agent, threadId?, workspaceTarball }`. `workspaceTarball` is the file service URN of a `.tar.gz` file.                            | `workspace-ready` with `revision` and `updatedAt`                    |
| `workspace-read`   | `{ agent, threadId? }`                                                                                                               | `workspace-state` with `revision`, `updatedAt`, and `files`          |
| `workspace-update` | `{ agent, threadId?, writes?: [{ path, content }], deletes?: [path] }`                                                               | `workspace-updated` with `revision`, `writeCount`, and `deleteCount` |

A missing `threadId` or `messageId` is generated. `stream` events carry `agent`, `threadId`, `messageId` (of the reply), and `replyTo` (the message ID). By default each carries a text `content` delta. With `rawChunks: true`, each instead carries a `chunk` of `{ type, payload }`, including `tool-call`, `tool-result`, and `reasoning-delta` chunks, and the service also sends `workspace-change` events. In both modes the service sends a `chunk` of type `heartbeat` every 15 seconds while a reply is in progress, and `model-waiting` and `model-resumed` chunks while an agent that waits for the model key's limit is waiting (see [Model endpoint](#model-endpoint)). The last `stream` event has `done: true`, with `output` and `usage`; when a reply stops early, for example at the agent's time or step limit, it has an `error` chunk with a `code` of `GENERATION_DEADLINE` or `MAX_STEPS`. A message that goes to the [request queue](#request-queue) instead gets a single `stream` event with `done: true` and a `queued` chunk whose payload is the request. The service also sends a `job-update` event with the request whenever one of the user's queued requests changes, to every connection the user has open on that pod.

## Events

The agent service sends the following domain events under the `agent-service` namespace:

| Event                       | Description                                                      |
| :-------------------------- | :--------------------------------------------------------------- |
| `thread-created`            | A user started a conversation thread with an agent.              |
| `thread-deleted`            | A thread was deleted, because the user deleted it or it expired. |
| `workspace-created`         | A thread's workspace was created from an uploaded file.          |
| `workspace-creation-failed` | Creating a thread's workspace from an uploaded file failed.      |
| `agent-job-finished`        | A queued AI request finished: ready to review, done, failed or cancelled. |

The `agent-job-finished` notification type emails the person who queued the request when it finishes, if they turned on **Also email me when a request finishes** (`PUT /jobs/preferences`). It is a direct notification: the event carries the address only for those users. Set `AGENT_ADMIN_APP_URL` to include a link to the request in the email.

The service doesn't consume domain events, but it listens for configuration service updates so that changed agent configuration applies without waiting for its cache to expire.

## Audit actions

Agent service records audit events in the `agent-service` namespace of the [audit service](audit-service.md). Records are written to the tenant of the agent configuration. Agent interactions have the agent as the resource (`{ type: 'agent', id: <agent ID>, name: <agent name> }`); thread deletion has the thread as the resource (`{ type: 'thread', id: <thread ID> }`). The thread ID is the correlation ID, and `agentId` and `threadId` are in the metadata. All actions are version 1.

| action                   | category       | severity | retention class | recorded when                                                                                                                               |
| :----------------------- | :------------- | :------- | :-------------- | :------------------------------------------------------------------------------------------------------------------------------------------ |
| agent.message.sent       | data-access    | info     | compliance      | A message to an agent is accepted, over REST or socket.io, with `messageLength` (characters of text) and `attachmentCount` in the metadata. |
| agent.response.completed | runtime        | info     | compliance      | An agent's response finishes, with `responseLength` and `hasStructuredOutput` in the metadata. See the statuses below.                      |
| agent.tool.invoked       | runtime        | info     | compliance      | An agent calls a tool, with `toolId` and `toolType` (`builtin`, `api` or `mcp`) in the metadata. See the statuses below.                    |
| agent.delegation.started | runtime        | info     | compliance      | An agent delegates a subtask to another agent, with the delegating agent as the resource and `delegateAgentId` in the metadata.             |
| thread.deleted           | administrative | info     | standard        | A user deletes one of their own threads through the API.                                                                                    |

The outcome is in the `status` of the record, not in the action name, so failures can be found with the `status` query filter:

- `agent.tool.invoked` has status `failure` when the tool throws, fails input or output validation, or an MCP tool returns an error. `errorCode` in the metadata is the code of the error, or its name when it has no code (for example `ValidationError`).
- `agent.response.completed` has status `failure` when the response stops with an error, with `errorCode` such as `GENERATION_DEADLINE` (time limit), `MAX_STEPS` (step limit), `ABORTED`, or the error name. It has status `blocked` when a guardrail stops the response, with `errorCode: 'TRIPWIRE'` and the `processorId` of the guardrail.
- Other records have status `success`.

The actor is the user who sent the message, or the service account for service-triggered calls. Tool calls and delegations made by a delegated agent are recorded with that agent's ID and the same user and thread, so each delegation in an agentic loop has its own record. Each tool call produces one `agent.tool.invoked` record.

Message and response content, tool inputs and outputs, delegation prompts, error messages, structured output values, and token counts are never recorded. Messages rejected because the user lacks a required role, or that cannot be processed (for example, an attachment cannot be read), are not recorded.

Not recorded by agent service:

- Changes to agent configuration. Agents are configured in the [configuration service](configuration-service.md), which records `configuration.updated` and `configuration.deleted` with a change set, including changes to `instructions`, `tools`, `userRoles` and `mcp`, in the `configuration-service` namespace.
- Threads deleted when they expire. These are signalled by the `thread-deleted` event.

Tool calls can be high volume, so agent service sends audit events in batches of up to 100 events, and sends any remaining events on shutdown. Audit failures are logged by the SDK and do not fail the agent interaction. The agent service account requires the `audit-writer` role of `urn:ads:platform:audit-service`.

Audit recording is on by default. Set the environment variable `AGENT_AUDIT_ENABLED=false` on agent service to turn it off, or `true` to turn it on regardless of the SDK `AUDIT_ENABLED` variable, which applies when `AGENT_AUDIT_ENABLED` is not set. The action catalog is still registered while recording is off, so turning it back on needs only a restart.

## Code examples

### Configure an agent

Agents are configured using the [configuration service](configuration-service.md). This requires the configuration service `configuration-admin` role.

```typescript
const configurationServiceUrl = 'https://configuration-service.adsp.alberta.ca';

const request = {
  operation: 'UPDATE',
  update: {
    'my-assistant': {
      name: 'My Assistant',
      description: 'A helpful assistant for my application',
      instructions: 'You are a helpful assistant. Answer questions clearly and concisely.',
      userRoles: ['my-app-user'],
      tools: ['schemaDefinitionTool'],
    },
  },
};

await fetch(`${configurationServiceUrl}/configuration/v2/configuration/platform/agent-service`, {
  method: 'PATCH',
  headers: {
    Authorization: `Bearer ${accessToken}`,
    'Content-Type': 'application/json',
  },
  body: JSON.stringify(request),
});
```

### List available agents

```typescript
const agentServiceUrl = 'https://agent-service.adsp.alberta.ca';

const response = await fetch(`${agentServiceUrl}/agent/v1/agents`, {
  method: 'GET',
  headers: {
    Authorization: `Bearer ${accessToken}`,
  },
});

// For example: { agents: [{ id: 'formGenerationAgent', name: 'Form Generation Agent' }] }
const { agents } = await response.json();
```

### Message an agent (REST API)

Send a message to an agent and receive a complete response. Each request starts a new thread, so include any earlier messages the agent needs in the request (the body can be an array of messages). If the agent has an `outputSchema` configured, the response will also include an `output` field with structured data.

```typescript
const agentServiceUrl = 'https://agent-service.adsp.alberta.ca';
const agentId = 'my-assistant';

const response = await fetch(`${agentServiceUrl}/agent/v1/agents/${agentId}`, {
  method: 'POST',
  headers: {
    Authorization: `Bearer ${accessToken}`,
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({
    content: 'Hello, can you help me with a question?',
  }),
});

const { agent, content, output } = await response.json();

// content contains the text response
// output contains structured data if outputSchema was configured (absent otherwise)
if (output) {
  console.log('Structured response:', output);
}
```

### Stream agent responses (WebSocket)

Connect via WebSocket for real-time streaming responses. The WebSocket endpoint uses Socket.IO, with the tenant name as the namespace, and requires the `agent-user` role (see [socket.io interface](#socketio-interface)). When the response is complete, the done event will include any structured `output` if the agent has an `outputSchema` configured.

```typescript
import { io } from 'socket.io-client';

const socket = io('https://agent-service.adsp.alberta.ca/My Tenant', {
  auth: {
    token: accessToken,
  },
});

// The service sends a message once it is ready to receive messages.
socket.once('message', () => {
  // Send a message to an agent
  socket.send({
    agent: 'my-assistant',
    threadId: 'optional-thread-id',
    messageId: 'optional-message-id',
    content: 'Hello, can you help me?',
    context: {
      // Optional context data for the agent
    },
  });
});

// Receive streaming response
socket.on('stream', (data) => {
  const { agent, threadId, messageId, replyTo, content, chunk, output, done } = data;
  if (chunk?.type === 'heartbeat') {
    return;
  } else if (chunk?.type === 'error') {
    console.error('Reply stopped:', chunk.payload.code, chunk.payload.message);
  } else if (done) {
    console.log('Response complete');
    // If the agent has a outputSchema, structured data is included here
    if (output) {
      console.log('Structured response:', output);
    }
  } else {
    // Streaming text content arrives as deltas
    process.stdout.write(content);
  }
});

// Handle errors
socket.on('error', (message) => {
  console.error('Agent error:', message);
});

socket.on('session-expired', () => {
  // Reconnect with a fresh access token.
});
```

#### Token usage and conversation length

When the provider reports token usage, the done event also includes `usage`:

| Field                 | Meaning                                                                                                                                |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `contextTokens`       | Input tokens of the agent's last model call: how much of the context window the conversation takes up                                  |
| `contextWindowTokens` | The model's context window, from `AGENT_MODEL_CONTEXT_TOKENS` (default 256,000)                                                        |
| `totalTokens`         | Every token the reply used across its model calls, including calls tools make, such as form generation, and the prompt injection check |
| `outputTokens`        | Tokens the model wrote                                                                                                                 |
| `modelCalls`          | Number of model calls the reply made                                                                                                   |

After each reply, a `conversation-status` event says how the conversation stands. `state` is one of:

- `ok`: nothing to tell the user.
- `notice`: memory has started keeping the conversation short, which is normal but means early details may be missed. `reason` is `summarised` (observational memory has replaced older messages with notes) or `older-messages-dropped` (an agent without observational memory now reads only its most recent `messageLimit` messages). For the Access Service agent, `reason` can also be `long-conversation`: the conversation takes up at least `AGENT_ACCESS_LONG_CONVERSATION_TOKENS` tokens (default 6,000), so a new chat would answer more cheaply.
- `warning`: the conversation is close to what the assistant can handle well. `reason` is `near-context-limit` (it takes up at least 70% of the context window) or `notes-condensed` (observational memory has condensed its notes, which takes a very long conversation).

```typescript
socket.on('conversation-status', ({ threadId, contextTokens, contextWindowTokens, state, reason }) => {
  if (state === 'warning') {
    console.log(`Thread ${threadId} is close to the assistant's limit (${reason}); suggest starting a new chat.`);
  }
});
```

Observational memory summarises older messages at `AGENT_OM_MESSAGE_TOKENS` unobserved tokens (default 30,000) and condenses its notes at `AGENT_OM_OBSERVATION_TOKENS` (default 40,000).

#### Shared token budget

Every agent uses the same model key, so the service can hold agents to a token budget for that key. Before a message reaches the model, the service estimates the reply from the agent's recent replies. When the estimate does not fit but will within `AGENT_LIVE_WAIT_MAX_MS` (2 minutes by default), the message waits in line, with `model-waiting` and `model-resumed` chunks telling the client, and then runs. When it won't fit by then, the model is not called and the client gets a final stream event (`done: true`) with an error chunk with code `RATE_LIMITED` and a message saying how many seconds to wait; for a request the [request queue](#request-queue) can take, the client can offer to queue it instead. A rate-limit failure (HTTP 429) from the model provider during a reply is sent as an error chunk with the same code.

| Variable                            | Default | Meaning                                                                                        |
| ----------------------------------- | ------- | ---------------------------------------------------------------------------------------------- |
| `AGENT_TOKEN_LIMIT_PER_MINUTE`      | `0`     | Tokens per minute across all agents; `0` is off                                                |
| `AGENT_TOKEN_LIMIT_PER_5_MINUTES`   | `0`     | Tokens per 5 minutes across all agents; `0` is off                                             |
| `AGENT_TOKEN_AGENT_SHARES`          | `''`    | Share of each limit an agent may use, such as `AccessServiceAgent=0.3,formGenerationAgent=0.5` |
| `AGENT_USER_TOKEN_LIMIT_PER_MINUTE` | `0`     | Tokens per minute for one user; `0` is off                                                     |
| `AGENT_TOKEN_WARN_RATIO`            | `0.7`   | Share of a limit at which a warning is logged, once each time usage crosses it                 |

Shares are clamped to 0..1, and malformed entries are logged and ignored. Agents without a share, or with a share of 0, are held only to the overall limits. A message holds its estimate against the budget from the moment it is allowed until its reply's usage is known, so messages sent at the same time cannot overshoot a limit; a reply that fails keeps its estimate counted until it leaves the window. Each pod enforces its own budget, so with several pods set the limits to the key's limit divided by the number of pods.

```typescript
socket.on('stream', ({ chunk }) => {
  if (chunk?.type === 'error' && chunk.payload?.code === 'RATE_LIMITED') {
    console.log(chunk.payload.message); // The AI service is busy right now. Please try again in about 40 seconds.
  }
});
```

#### Model endpoint

Every agent calls one OpenAI-compatible endpoint, `MODEL_URL`, with the key `MODEL_API_KEY`. `MODEL` is the model for agents that don't set `model.id` in their configuration. On the Government of Alberta network the endpoint is MaaS (`https://maas.int.gov.ab.ca/v1`). MaaS certificates are signed by the GoA Root CA, so the pod trusts it through `NODE_EXTRA_CA_CERTS=/etc/certs/goa-root.pem`, mounted from the optional `agent-service-ca` secret (key `certificate`).

Models differ in what they can do, so each limit is a comma-separated list of model IDs:

| Variable                   | Default | Meaning                                                                                                                                                              |
| -------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MODELS_WITHOUT_STREAMING` | `''`    | Models called without streaming. The whole reply is then sent to the client as a stream, in one block, so a model that garbles streamed tool calls can still be used |
| `MODELS_WITHOUT_IMAGES`    | `''`    | Models that can't read images. Each attached image is replaced with a note, so the model says it couldn't see it instead of guessing                                 |
| `MODELS_WITHOUT_TOOLS`     | `''`    | Models that can't call tools. An agent with tools, sub-agents or a workspace configured with one uses `MODEL` instead, and a warning is logged                       |
| `MODEL_CONNECTION_RETRIES` | `2`     | Retries, with a growing delay, of a model call whose connection fails or that gets a 502 or 503 before any reply. A rate limit (429) is not retried                  |

For example, on MaaS:

```bash
MODEL_URL=https://maas.int.gov.ab.ca/v1
MODEL=qwen3-coder/Qwen/Qwen3-Coder-Next
MODELS_WITHOUT_STREAMING=GOA-Default,gemma4/google/gemma-4-31b-it
MODELS_WITHOUT_IMAGES=qwen3-coder/Qwen/Qwen3-Coder-Next,gpt-oss-120b/openai/gpt-oss-120b
MODELS_WITHOUT_TOOLS=gpt-oss-120b/openai/gpt-oss-120b
```

The endpoint's own error messages are never sent to the client, because they can name the key's owner. A failed model call ends the reply with an error chunk with code `MODEL_ERROR` and a plain message: the service isn't responding (no answer, a refused key, or a server error), or it couldn't answer this message (400, 413 or 422, such as a conversation too long for the model). A MaaS token limit is sent as `RATE_LIMITED` with the key's window, such as "Please try again within 5 minutes." The same plain message replaces the endpoint's in a `tool-error` chunk, and is what a supervisor agent gets when a sub-agent's model call fails.

A form build (`formGenerationAgent`) makes many model calls in a row, so a token limit pauses it instead of failing the step: the run sends a `form-generation-progress` event with `phase: 'waiting'` and `waitMs`, waits (30 seconds unless the endpoint gives a retry time), sends `phase: 'resumed'`, and calls again. The run's deadline still applies.

Every agent's model calls, and the prompt injection check of its messages, wait the same way rather than ending the reply: while a call waits, the reply's `stream` events carry a `chunk` of type `model-waiting` with `waitMs`, then `model-resumed` when it calls again, and heartbeats keep the connection open in between. A reply waits at most `AGENT_LIVE_WAIT_MAX_MS` in all (2 minutes by default), after which the user can queue the request instead; the form build's chat agent waits up to 6 minutes, a little over one MaaS window. A reply that still can't go ahead ends with `RATE_LIMITED`.

The form build's chat agent is sent only the outline of a large document (8,000 characters or 4 pages and up): each section's ID, title and length. The build reads the section text itself, and the agent reads one section with `documentExtractTool` and its `sectionId` when it needs the exact wording. The document's text stays in the message, so the prompt injection check still reads it once, when it is attached.

#### Request queue

Big requests to Form AI (`formGenerationAgent`), the PDF template agent (`pdfGenerationAgent`) and the email template agent (`notificationEmailTemplateAgent`) wait in a queue and run in the background, so they don't take the shared model key from people chatting live. The Access Service agent never queues: its tools read Keycloak with the user's own sign-in, which expires long before a queued request would run.

**What is big.** Before a message reaches the model, the service estimates its size without AI, from the message, its context and its attachments, read the way the agent will read them. A form build from documents with `autoQueuePages` pages (4) or a document of `autoQueueCharacters` characters (8,000) is big; any other message is big when its estimate is over `autoQueueTokens` (25,000). `POST /agents/{agentId}/size` answers the same question, so a client can say so before the user sends. A message is only queued when its context names the form definition (`formDefinitionId`), PDF template (`pdfDefinitionId`) or notification event (`notificationTypeId` and `notificationType`) it is about. A user can also queue a message on purpose by sending it with `queue: 'soon'` or `queue: 'tonight'`, for example after `RATE_LIMITED`.

**When it runs.** A worker in agent-service takes one request at a time (`AGENT_QUEUE_MAX_RUNNING`) in order. A `soon` request starts once the key has room; a `tonight` request waits for quiet hours (7 PM to 7 AM, Mountain time). Background work uses only spare room: before each of its model calls, the key's use over the last 5 minutes must be under the background share of its limit, 30% in the day and 90% in quiet hours, so live chats always have the rest. A request runs as the user who queued it, with the roles they had then, using agent-service's own account because their sign-in has expired by then; it can only download the files attached to it.

**What it changes.** A form build saves to the form definition page by page, as it does live, and the form editor warns that the AI is still building. A PDF or email request never changes the live template: the agent edits a copy kept with the request, and the request finishes in `review` with the changed fields. The user applies the draft (`POST /jobs/{jobId}` with `operation: 'apply'`), discards it, or keeps chatting about it on the socket with `jobId`, which edits the same draft. Applying answers `409` when the live template changed since the request was queued, unless sent with `force: true`; a request whose template changed before it ran fails with that reason, and `retry` runs it on the latest version. The request's `result` records the `resolution`, `resolvedAt`, and `resolvedBy` (the owner, or a tenant admin who applied or discarded it).

**Surviving crashes and restarts.** Requests are rows in the `agent_jobs` table of the service's Postgres database, created on startup with `agent_queue_settings` and `agent_user_preferences`, so nothing is held only in memory:

- A worker claims a request with a lease (`AGENT_QUEUE_LEASE_MS`, 2 minutes) and renews it every `AGENT_QUEUE_HEARTBEAT_MS` (20 seconds) while it runs. Claims use `FOR UPDATE SKIP LOCKED` under an advisory lock, so pods never run the same request twice or more than `AGENT_QUEUE_MAX_RUNNING` at once.
- If the pod crashes, the lease lapses and the next poll, on any pod, puts the request back in line. Every change a worker makes is guarded by its lease, so a worker that stalled and lost a request can't overwrite what the next one did.
- A form build saves its plan and each finished page to the request, so after a restart it continues from the next page without planning again. A PDF or email request starts its draft again, which is safe because nothing live changed.
- On shutdown (SIGTERM) running requests go straight back in line without using up a try. A request that keeps failing, or keeps losing its worker, is marked `failed` after `AGENT_QUEUE_MAX_ATTEMPTS` tries (3); a refusal for the key's limit waits and tries again without using one.
- Without `DB_HOST`, requests are kept in memory and lost on restart, and a warning is logged.

Finished requests and their chats are removed after `retentionDays` (14). The platform team can change the settings below on the **Queue** tab of the Agent service page, or with `PUT /queue/settings`; they are saved in the database, so every pod uses them within 30 seconds. The environment variables set their defaults.

| Setting               | Variable                                                    | Default        |
| --------------------- | ----------------------------------------------------------- | -------------- |
| `paused`              |                                                             | `false`        |
| `quietHours`          | `AGENT_QUEUE_QUIET_START`, `AGENT_QUEUE_QUIET_END`          | `19:00`, `07:00` |
| `autoQueueTokens`     | `AGENT_QUEUE_AUTO_TOKENS`                                   | `25000`        |
| `autoQueuePages`      | `AGENT_QUEUE_AUTO_PAGES`                                    | `4`            |
| `autoQueueCharacters` | `AGENT_QUEUE_AUTO_CHARACTERS`                               | `8000`         |
| `backgroundShare`     | `AGENT_QUEUE_DAY_SHARE`, `AGENT_QUEUE_QUIET_SHARE`          | `0.3`, `0.9`   |
| `maxWaitingPerUser`   | `AGENT_QUEUE_MAX_WAITING_PER_USER`                          | `5`            |
| `retentionDays`       | `AGENT_QUEUE_RETENTION_DAYS`                                | `14`           |

| Variable                     | Default            | Meaning                                                                        |
| ---------------------------- | ------------------ | ------------------------------------------------------------------------------ |
| `AGENT_QUEUE_ENABLED`        | `true`             | `false` answers every request live, as before                                  |
| `AGENT_QUEUE_TIME_ZONE`      | `America/Edmonton` | Time zone of the quiet hours                                                   |
| `AGENT_QUEUE_POLL_MS`        | `5000`             | How often the worker looks for a request to start                              |
| `AGENT_QUEUE_LEASE_MS`       | `120000`           | How long a worker's hold on a running request lasts without a heartbeat        |
| `AGENT_QUEUE_HEARTBEAT_MS`   | `20000`            | How often a worker renews its hold                                             |
| `AGENT_QUEUE_MAX_ATTEMPTS`   | `3`                | Tries before a request is marked failed                                        |
| `AGENT_QUEUE_MAX_RUNNING`    | `1`                | Requests running at once across all pods                                       |
| `AGENT_QUEUE_JOB_TIMEOUT_MS` | `7200000`          | Time limit of a background run, which is paced and so longer than a live reply |
| `AGENT_TARGET_THREAD_TTL_DAYS` | `14`             | Days a chat about a form or template is kept after its last message           |
| `AGENT_LIVE_WAIT_MAX_MS`     | `120000`           | How long a live reply waits for room on the key                                |
| `AGENT_ADMIN_APP_URL`        | `''`               | Address of the tenant admin app, for links in "request finished" emails       |

```typescript
// A big message is queued instead of answered.
socket.on('stream', ({ chunk }) => {
  if (chunk?.type === 'queued') {
    const { id, position, estimatedStart, reason } = chunk.payload;
    console.log(`${reason} Request ${id} is number ${position} in line, likely starting ${estimatedStart}.`);
  }
});
socket.on('job-update', ({ id, status, progress }) => console.log(id, status, progress?.message));

// Once it is ready to review, apply its draft to the live template.
await fetch(`${agentServiceUrl}/agent/v1/jobs/${id}`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ operation: 'apply' }),
});
```

#### Model key usage

MaaS doesn't tell a key's holder how much of the key's limits it has used, so agent-service records every model call itself: its tokens, the tenant, agent and user it was for, and whether MaaS refused it for the key's limit, in which case MaaS's own count is kept too. Messages the [shared token budget](#shared-token-budget) turns away are recorded as well. With `DB_HOST` set, calls go to the `agent_model_usage` table in the service's Postgres database, created on startup, so every pod sees the same usage and it survives restarts; without it, the last day is kept in memory.

`GET /agent/v1/usage` returns the usage in the last 5 minutes, hour and day, the last 5 minutes against the key's five-minute limit, tokens per minute for the last hour, a breakdown by agent and tenant, and limit hits in the last hour. The key is shared by every tenant, so only core users and users with the tenant service's `tenant-admin` role (`urn:ads:platform:tenant-service:tenant-admin`) in a tenant named in `AGENT_KEY_USAGE_TENANTS` may see it; everyone else gets `403`. The tenant admin app shows it live on the **Usage** tab of the Agent service page.

| Variable                              | Default             | Meaning                                                                         |
| ------------------------------------- | ------------------- | ------------------------------------------------------------------------------- |
| `AGENT_KEY_USAGE_TENANTS`             | `platform,autotest` | Tenants, by name, whose tenant admins may see the key usage                     |
| `AGENT_KEY_TOKEN_LIMIT_PER_5_MINUTES` | `0`                 | The key's MaaS limit per 5 minutes; `0` shows `AGENT_TOKEN_LIMIT_PER_5_MINUTES` |
| `AGENT_USAGE_RETENTION_DAYS`          | `30`                | Days of usage kept in the database                                              |
| `AGENT_USAGE_PRUNE_CRON`              | `15 3 * * *`        | When usage older than `AGENT_USAGE_RETENTION_DAYS` is removed                   |

Usage is recorded across every pod, so it's shown against the key's own limit. MaaS limits a key's tokens in five-minute windows. With one pod, set `AGENT_TOKEN_LIMIT_PER_5_MINUTES` to the key's MaaS limit and leave `AGENT_KEY_TOKEN_LIMIT_PER_5_MINUTES` at `0`. With several pods, set `AGENT_KEY_TOKEN_LIMIT_PER_5_MINUTES` to the key's limit, and `AGENT_TOKEN_LIMIT_PER_5_MINUTES` to the key's limit divided by the number of pods. When another environment shares the key, its calls are not in this environment's usage; MaaS's own count, shown with the latest limit hit, includes them.

The same summary is pushed live over socket.io on the `/_key-usage` namespace, when it connects and then at most once a second while calls are recorded (and every 5 seconds as usage ages out of the windows). A user who may not see it is refused with a `connect_error`. Shortly before the viewer's token expires, the service sends `session-expired` and disconnects; reconnecting with a fresh token checks the role again.

```typescript
const usage = io(`${agentServiceUrl}/_key-usage`, { auth: { token } });
usage.on('key-usage', ({ last5Minutes, limits }) => {
  console.log(`${last5Minutes.tokens} of ${limits.per5Minutes} tokens in the last 5 minutes`);
});
```

#### Model usage history

The usage ledger keeps calls for `AGENT_USAGE_RETENTION_DAYS`. For longer, agent-service also reports each tenant's usage to [value service](value-service.md) once a minute, as records of the `model-usage` value in the `agent-service` namespace, written to the tenant the calls were for. Each record totals one agent and model's calls in that minute, with these metrics (a metric with nothing to count is left out):

| Metric                                                                    | Counts                                                                               |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `agent-service:model-usage:tokens`, `:input-tokens`, `:output-tokens`     | Tokens used                                                                          |
| `agent-service:model-usage:calls`                                         | Model calls: answered, refused for the key's limit, or failed                        |
| `agent-service:model-usage:rate-limited`                                  | Calls MaaS refused because the key was over its limit                                |
| `agent-service:model-usage:refused`                                       | Messages the [shared token budget](#shared-token-budget) turned away                 |
| `agent-service:model-usage:errors`                                        | Calls that failed for another reason                                                 |
| `agent-service:agent:{agent}:tokens`, `agent-service:agent:{agent}:calls` | Tokens and calls of one agent; calls made outside a message are under `unattributed` |

Value service rolls these up by day and month like any other metrics, so they last as long as value service keeps them. A tenant's **Reports** page in the tenant admin app shows its own usage under **Agent**, with the busiest agents. Core users with `value-platform-metrics-reader` can read every tenant's usage from `/value/v1/agent-service/values/model-usage/platform-metrics`. Calls made for core users, with no tenant, are not reported.

#### Access Service agent

`AccessServiceAgent` answers Access Service and Keycloak questions with read-only live tools and documented guidance. To keep each model call small:

- Each call gets only the tools and instruction sections its question needs: environment and realm tools, client and app tools, or people and role tools, picked from the predefined question hint, the question's words (an ADSP ID such as `urn:ads:platform:form-service` brings the client and app tools) and the tools used in the last few messages. A question that matches none gets every tool.
- How-to and concept questions are answered from the `getAccessGuide` tool, which returns one documented topic. The same topics are available without a model call at `GET /agent/v1/access/guide/:topic`, which returns `{ topic, title, markdown }`; the tenant admin app uses it to answer predefined questions about documented topics.
- Tool results are shown to the user as cards, so the model gets a compact summary of each result, and results from turns before the previous one are replaced with a short note in later requests (the thread keeps them). After a tool whose card fully answers a request to list or show something, the reply ends without a written answer.
- It keeps its own short history without observational memory.

| Variable                                | Default | Meaning                                                   |
| --------------------------------------- | ------- | --------------------------------------------------------- |
| `AGENT_ACCESS_LAST_MESSAGES`            | `8`     | Messages of the thread the agent reads                    |
| `AGENT_ACCESS_MAX_OUTPUT_TOKENS`        | `1000`  | Longest reply the model may write in one call             |
| `AGENT_ACCESS_LONG_CONVERSATION_TOKENS` | `6000`  | Context tokens at which to suggest a new chat; `0` is off |

```bash
curl -H "Authorization: Bearer $TOKEN" "$AGENT_SERVICE_URL/agent/v1/access/guide/token-expiry"
```

#### Notification email template agent

`notificationEmailTemplateAgent` writes and edits the email template of a notification type event from the template editor in the tenant admin app. The editor sends its state with each message as `context`:

| Field                 | Meaning                                                                                              |
| --------------------- | ---------------------------------------------------------------------------------------------------- |
| `emailTemplate`       | The email template in the editor (`subject`, `title`, `subtitle`, `body`), including unsaved changes |
| `handlebarsVariables` | Variables the template may use, as full paths such as `event.payload.form.definition.name`           |
| `notificationType`    | The event as `namespace:name`                                                                        |
| `notificationTypeId`  | The notification type; `emailNotificationGenerateTool` saves proposals to this type's event          |

Each model call gets the agent's instructions followed by this context as text; a body longer than 30,000 characters is cut off with a note not to rebuild it. To keep each call small:

- The model gets a one-line summary of each `emailNotificationGenerateTool` result (the fields saved, or why the save failed); the client still gets the full proposal in the `tool-result` chunk.
- When the model says what it changed in the same response as a proposal that was saved, the reply ends there. Otherwise the next call writes the reply without the template rules, the editor context or the tool.
- Bodies proposed in earlier turns are replaced with a short note in later requests, since the editor sends the current template with every message. Attachments and pasted content from turns before the previous one are replaced too. The thread keeps every message.
- Text extracted from an attached document is cut off at 16,000 characters.
- It keeps its own short history without observational memory, and makes at most 3 model calls per message.

| Variable                               | Default | Meaning                                                           |
| -------------------------------------- | ------- | ----------------------------------------------------------------- |
| `AGENT_NOTIFICATION_LAST_MESSAGES`     | `8`     | Messages of the thread the agent reads                            |
| `AGENT_NOTIFICATION_MAX_OUTPUT_TOKENS` | `6000`  | Longest reply the model may write in one call, including the body |

#### PDF template agent

`pdfGenerationAgent` edits the PDF template open in the tenant admin PDF Template Editor; the client sends `{ pdfDefinitionId }` as the message context. To keep each model call small:

- Each call gets short instructions and the saved template itself, so the agent edits and saves in one call instead of first calling `pdfConfigurationRetrievalTool`. The guidance on files from the user (design references and uploaded images) is added only while a file is part of the conversation.
- Long data URIs, such as the logo in the default header and footer, and long comments are shown to the model as placeholders like `[[elided-asset-1]]`. `pdfConfigurationUpdateTool` puts the original content back when it saves, and rejects a save that uses a placeholder the template does not have. Test data wrapped in a `data` object is saved at the root, where the template reads it.
- The model gets a short note for each save, while the client still gets the saved template in the tool result. Template copies from earlier turns are replaced with notes in later requests (the thread keeps them), and files from turns before the previous one are left out.
- A save is followed by a short closing reply that needs neither the template nor the tools.
- It keeps its own short history without observational memory.

| Variable                      | Default | Meaning                                       |
| ----------------------------- | ------- | --------------------------------------------- |
| `AGENT_PDF_LAST_MESSAGES`     | `8`     | Messages of the thread the agent reads        |
| `AGENT_PDF_MAX_OUTPUT_TOKENS` | `10000` | Longest reply the model may write in one call |

### Delete a thread

Delete one of your own threads, with its stored messages, context, and workspace, for example when the user starts a new chat. The response is `{ "deleted": false }` when you have no thread with that ID, so repeating the request is harmless. The thread ID is the `threadId` used on socket.io.

```typescript
const agentServiceUrl = 'https://agent-service.adsp.alberta.ca';

const response = await fetch(`${agentServiceUrl}/agent/v1/agents/${agentId}/threads/${threadId}`, {
  method: 'DELETE',
  headers: {
    Authorization: `Bearer ${accessToken}`,
  },
});

const { deleted } = await response.json();
```

### Configure a custom API tool

Agents can be configured with custom tools that call external APIs.

```typescript
const request = {
  operation: 'UPDATE',
  update: {
    'api-assistant': {
      name: 'API Assistant',
      instructions: 'You help users interact with external APIs.',
      tools: [
        'schemaDefinitionTool',
        {
          id: 'getWeather',
          type: 'api',
          description: 'Gets current weather for a location',
          inputSchema: {
            type: 'object',
            properties: {
              location: { type: 'string', description: 'City name' },
            },
            required: ['location'],
          },
          outputSchema: {
            type: 'object',
            properties: {
              temperature: { type: 'number' },
              conditions: { type: 'string' },
            },
          },
          method: 'GET',
          api: 'urn:ads:platform:weather-service:v1',
          path: '/weather',
          userContext: true,
        },
      ],
    },
  },
};
```

### Configure MCP server capabilities

Agents can be configured to use tools exposed by external MCP servers.

```typescript
const request = {
  operation: 'UPDATE',
  update: {
    'mcp-assistant': {
      name: 'MCP Assistant',
      instructions: 'Use MCP tools when they help answer user requests.',
      mcp: {
        servers: [
          {
            id: 'goa-design-system',
            url: 'https://example.com/mcp',
            headers: {
              Authorization: 'Bearer <mcp-token>',
            },
            // Optional: restrict to a subset of tools from this MCP server.
            capabilities: ['getComponent', 'searchTokens'],
          },
        ],
      },
    },
  },
};
```

When loaded, MCP tools are namespaced as `<serverId>_<toolName>` to avoid naming collisions across servers.

### Configure structured output

Agents can be configured with a JSON Schema to return structured data. This is useful for extracting machine-readable information from agent responses.

```typescript
const configurationServiceUrl = 'https://configuration-service.adsp.alberta.ca';

const request = {
  operation: 'UPDATE',
  update: {
    'data-extractor': {
      name: 'Data Extractor',
      description: 'Extracts structured data from unstructured text',
      instructions:
        'You are an expert at extracting structured information. Extract all relevant data and return it as valid JSON matching the provided schema.',
      outputSchema: {
        type: 'object',
        properties: {
          entities: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string' },
                type: { type: 'string', enum: ['person', 'organization', 'location'] },
                confidence: { type: 'number', minimum: 0, maximum: 1 },
              },
              required: ['name', 'type'],
            },
          },
          sentiment: {
            type: 'string',
            enum: ['positive', 'neutral', 'negative'],
          },
          summary: { type: 'string' },
        },
        required: ['entities', 'sentiment'],
      },
      tools: ['schemaDefinitionTool'],
    },
  },
};

await fetch(`${configurationServiceUrl}/configuration/v2/configuration/platform/agent-service`, {
  method: 'PATCH',
  headers: {
    Authorization: `Bearer ${accessToken}`,
    'Content-Type': 'application/json',
  },
  body: JSON.stringify(request),
});
```

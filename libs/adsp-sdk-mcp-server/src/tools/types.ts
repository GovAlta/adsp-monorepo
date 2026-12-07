import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { ServerToken } from '../signIn/serverSignIn';

export interface JsonSchemaObject {
  type: 'object';
  properties?: Record<string, unknown>;
  required?: string[];
}

export type McpTransportKind = 'stdio' | 'http';

/** Hosted mode only. Has no field for the caller's token, so no tool can forward it upstream. */
export interface CallerSignIn {
  directoryServiceUrl: string;
  /** This server's own core-realm token for the caller; throws UrlElicitationRequiredError until they sign in. */
  getCoreToken(): Promise<ServerToken>;
  /** The same token if the server holds one, without asking the caller to sign in. */
  findCoreToken(): Promise<ServerToken | undefined>;
  /** Drops the core-realm token, after ADSP rejected it, so the next call asks the caller to sign in again. */
  forgetCoreToken(): Promise<void>;
  /**
   * This server's token for the caller in a tenant realm; throws UrlElicitationRequiredError until they sign in there,
   * and TenantSignInRejectedError once when that sign-in was refused.
   */
  getTenantToken(realm: string): Promise<ServerToken>;
  forgetTenantToken(realm: string): Promise<void>;
  /** Hosted mode only: the browser confirmation a new tenant for this caller waits on. */
  tenantCreation?: CallerTenantCreation;
}

/** Bound to one caller, so a tool can't open or read another caller's confirmation. */
export interface CallerTenantCreation {
  /** The ADSP environment the tenant is created in, as the confirmation page shows it. */
  environment: string;
  /** The link the caller opens to approve creating `name`, and the elicitation it answers. Reused while it is open. */
  openConfirmation(name: string): Promise<{ url: string; elicitationId: string }>;
  /** The id of the tenant the caller created as `name`, while the server still remembers it. */
  findCreated(name: string): Promise<string | undefined>;
  /** After the tenant was rolled back, so the next call asks to create it again. */
  forgetCreated(name: string): Promise<void>;
}

export interface ToolCallContext {
  /** Aborted when the client cancels the call or disconnects. */
  signal?: AbortSignal;
  /** Set in hosted mode, where live tools never use the local CLI login. */
  caller?: CallerSignIn;
}

/**
 * MCP tool annotations are hints for the client, not enforcement. Offline tools answer from content bundled in the
 * package, so they read and declare a closed world; live tools call ADSP APIs and keep the spec's default open world.
 * Every live tool reads, except the ones that declare WRITE_TOOL_ANNOTATIONS.
 */
export const OFFLINE_TOOL_ANNOTATIONS = { readOnlyHint: true, openWorldHint: false } as const;
export const LIVE_TOOL_ANNOTATIONS = { readOnlyHint: true } as const;
/** A write that adds rather than deletes, and does something new each time it runs. */
export const WRITE_TOOL_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: true,
} as const;

export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: JsonSchemaObject;
  annotations: typeof OFFLINE_TOOL_ANNOTATIONS;
  /** JSON Schema for `structuredContent`. A tool that declares it must return `structuredContent` on success. */
  outputSchema?: { type: 'object'; [key: string]: unknown };
  /**
   * Must be a pure lookup/computation over `args` and this tool's own read-only data (docs, SDK reference) — no
   * network calls, filesystem writes, or other external side effects. `CallToolResult.isError` on the return value
   * is the MCP protocol's standard way to signal a handled failure (e.g. an unknown doc path); it is not a hidden
   * side effect, just a normal part of the result shape.
   */
  handler: (args: Record<string, unknown>, context?: ToolCallContext) => Promise<CallToolResult> | CallToolResult;
}

export function isOfflineTool(tool: ToolDefinition | LiveToolDefinition): tool is ToolDefinition {
  return !('kind' in tool);
}

export interface LiveToolDefinition {
  /** Required, not inferred from annotations, so a tool that calls ADSP can never pass for an offline one. */
  kind: 'live';
  name: string;
  description: string;
  inputSchema: JsonSchemaObject;
  annotations: typeof LIVE_TOOL_ANNOTATIONS | typeof WRITE_TOOL_ANNOTATIONS;
  /**
   * Unlike ToolDefinition.handler, this MAY make network calls and read local files (e.g. an
   * ADSP API call authenticated via a cached CLI login token) — it is not required to be a pure,
   * side-effect-free lookup. Kept as a distinct type so that invariant stays true and checkable
   * for every ToolDefinition-typed tool in this package.
   */
  handler: (args: Record<string, unknown>, context?: ToolCallContext) => Promise<CallToolResult> | CallToolResult;
}

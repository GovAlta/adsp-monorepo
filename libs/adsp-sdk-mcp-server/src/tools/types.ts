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
  /** Drops the core-realm token, after ADSP rejected it, so the next call asks the caller to sign in again. */
  forgetCoreToken(): Promise<void>;
  /**
   * This server's token for the caller in a tenant realm; throws UrlElicitationRequiredError until they sign in there,
   * and TenantSignInRejectedError once when that sign-in was refused.
   */
  getTenantToken(realm: string): Promise<ServerToken>;
  forgetTenantToken(realm: string): Promise<void>;
}

export interface ToolCallContext {
  /** Aborted when the client cancels the call or disconnects. */
  signal?: AbortSignal;
  /** Set in hosted mode, where live tools never use the local CLI login. */
  caller?: CallerSignIn;
}

/**
 * MCP tool annotations are hints for the client, not enforcement. Every tool here only reads, so all declare
 * `readOnlyHint`. Offline tools answer from content bundled in the package, so they also declare a closed world;
 * live tools call ADSP APIs and keep the spec's default open world.
 */
export const OFFLINE_TOOL_ANNOTATIONS = { readOnlyHint: true, openWorldHint: false } as const;
export const LIVE_TOOL_ANNOTATIONS = { readOnlyHint: true } as const;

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
  annotations: typeof LIVE_TOOL_ANNOTATIONS;
  /**
   * Unlike ToolDefinition.handler, this MAY make network calls and read local files (e.g. an
   * ADSP API call authenticated via a cached CLI login token) — it is not required to be a pure,
   * side-effect-free lookup. Kept as a distinct type so that invariant stays true and checkable
   * for every ToolDefinition-typed tool in this package.
   */
  handler: (args: Record<string, unknown>, context?: ToolCallContext) => Promise<CallToolResult> | CallToolResult;
}

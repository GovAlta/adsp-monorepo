const TRUNCATION_MARKER = '…[truncated]';
const REDACTION_MARKER = '[REDACTED]';
const MAX_NESTED_DEPTH = 3;
const MAX_AGGREGATE_MEMBERS = 5;
const MAX_ERROR_NODES = 32;
const MAX_DESCRIPTOR_READS = 512;
const MAX_PROTOTYPE_READS = 64;
const MAX_PROTOTYPE_DEPTH = 4;
const MAX_REDUCTIONS = 128;
const MAX_JSON_BYTES = 8_192;

const LIMITS = {
  name: { output: 128, scan: 512 },
  message: { output: 1_024, scan: 4_096 },
  code: { output: 128, scan: 512 },
  method: { output: 16, scan: 512 },
  origin: { output: 512, scan: 4_096 },
  stack: { output: 4_096, scan: 16_384 },
} as const;

const SAFE_FALLBACK: Readonly<SerializedError> = Object.freeze({
  name: 'SerializationError',
  message: 'Unable to serialize error safely',
  truncated: true,
});

// All expressions operate on strings clipped to at most 16,384 code units. Quantifiers are
// explicitly bounded so hostile input cannot create unbounded regex work.
const COOKIE_HEADER = /\b(cookie|set-cookie)([ \t]{0,32}:[ \t]{0,32})[^\r\n]{1,16384}/giu;
const AUTHORIZATION_HEADER =
  /\b(authorization|proxy-authorization)([ \t]{0,32}:[ \t]{0,32})[^\r\n]{1,16384}/giu;
const CREDENTIAL_URL =
  /\b((?:https?|mongodb(?:\+srv)?|postgres(?:ql)?|mysql|mariadb|redis|rediss|amqp|amqps):\/\/)[^@\s/?#]{1,16384}@/giu;
const BEARER_TOKEN = /\bbearer[ \t]{1,32}[^\s,;'"<>]{1,16384}/giu;
const JWT = /\b[A-Za-z0-9_-]{8,4096}\.[A-Za-z0-9_-]{8,4096}\.[A-Za-z0-9_-]{8,4096}\b/gu;
const SENSITIVE_ASSIGNMENT =
  /\b(authorization|proxy-authorization|password|passwd|pwd|client[_-]?secret|access[_-]?token|refresh[_-]?token|id[_-]?token|api[_-]?key|user[ \t]{0,8}id|uid)([ \t]{0,32}[:=][ \t]{0,32})(?:"[^"\r\n]{0,16384}"|'[^'\r\n]{0,16384}'|[^\s,;&]{1,16384})/giu;
const ENCODED_KEY_JOINER = '(?:[_\\t -]|%5f|%2d|%20|%09)?';
const ENCODED_SENSITIVE_KEY = [
  encodedAsciiWord('authorization'),
  `${encodedAsciiWord('proxy')}${ENCODED_KEY_JOINER}${encodedAsciiWord('authorization')}`,
  encodedAsciiWord('password'),
  encodedAsciiWord('passwd'),
  encodedAsciiWord('pwd'),
  `${encodedAsciiWord('client')}${ENCODED_KEY_JOINER}${encodedAsciiWord('secret')}`,
  `${encodedAsciiWord('access')}${ENCODED_KEY_JOINER}${encodedAsciiWord('token')}`,
  `${encodedAsciiWord('refresh')}${ENCODED_KEY_JOINER}${encodedAsciiWord('token')}`,
  `${encodedAsciiWord('id')}${ENCODED_KEY_JOINER}${encodedAsciiWord('token')}`,
  `${encodedAsciiWord('api')}${ENCODED_KEY_JOINER}${encodedAsciiWord('key')}`,
  `${encodedAsciiWord('user')}${ENCODED_KEY_JOINER}${encodedAsciiWord('id')}`,
  encodedAsciiWord('uid'),
].join('|');
const ENCODED_SENSITIVE_ASSIGNMENT = new RegExp(
  `(^|[^A-Za-z0-9_%])(${ENCODED_SENSITIVE_KEY})((?:[ \\t]|%20|%09){0,32}(?::|=|%3a|%3d)(?:[ \\t]|%20|%09){0,32})(?:"[^"\\r\\n]{0,16384}"|'[^'\\r\\n]{0,16384}'|[^\\s,;&#]{1,16384})`,
  'giu',
);
const SUPPORTED_URL =
  /\b(?:https?|mongodb(?:\+srv)?|postgres(?:ql)?|mysql|mariadb|redis|rediss|amqp|amqps):\/\/[^\s]{1,16384}/giu;
const HTTP_METHOD = /^[A-Za-z0-9!#$%&'*+\-.^_`|~]{1,16}$/u;

export interface SerializedError {
  name: string;
  message: string;
  code?: string | number;
  status?: number;
  method?: string;
  origin?: string;
  stack?: string;
  cause?: SerializedError;
  errors?: SerializedError[];
  truncated?: true;
  circular?: true;
}

export interface SerializeErrorOptions {
  includeStack?: boolean;
  includeOrigin?: boolean;
}

interface SerializationState {
  ancestors: WeakSet<object>;
  descriptorReads: number;
  prototypeReads: number;
  nodes: number;
  exhausted: boolean;
}

interface SanitizedString {
  value: string;
  truncated: boolean;
}

type PropertyRead =
  | { status: 'value'; value: unknown }
  | { status: 'missing' }
  | { status: 'failed' };

interface SafeOptions {
  includeStack: boolean;
  includeOrigin: boolean;
}

function fallback(): SerializedError {
  return { ...SAFE_FALLBACK };
}

function normalizeUnicode(value: string): string {
  let normalized = '';
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        normalized += value[index] + value[index + 1];
        index++;
      } else {
        normalized += '\ufffd';
      }
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      normalized += '\ufffd';
    } else {
      normalized += value[index];
    }
  }
  return normalized;
}

function redactAmbiguousCredentialUrl(value: string, inputClipped: boolean): string {
  return value.replace(SUPPORTED_URL, (candidate) => {
    const schemeEnd = candidate.indexOf('://') + 3;
    const authorityEndCandidates = ['/', '?', '#']
      .map((separator) => candidate.indexOf(separator, schemeEnd))
      .filter((index) => index >= 0);
    const authorityEnd = authorityEndCandidates.length ? Math.min(...authorityEndCandidates) : candidate.length;
    const authority = candidate.slice(schemeEnd, authorityEnd);
    const colon = authority.indexOf(':');
    const suffix = colon >= 0 ? authority.slice(colon + 1) : '';
    const looksLikePort = /^[0-9]{1,5}$/u.test(suffix);
    const lowerAuthority = authority.toLowerCase();
    const encodedAt = lowerAuthority.indexOf('%40');
    const beforeEncodedAt = encodedAt >= 0 ? lowerAuthority.slice(0, encodedAt) : '';
    const hasEncodedUserInfo =
      encodedAt >= 0 && (beforeEncodedAt.includes(':') || beforeEncodedAt.includes('%3a'));
    const hasClippedUserInfo = inputClipped && colon >= 0 && !authority.includes('@') && !looksLikePort;

    return hasEncodedUserInfo || hasClippedUserInfo
      ? `${candidate.slice(0, schemeEnd)}${REDACTION_MARKER}${candidate.slice(authorityEnd)}`
      : candidate;
  });
}

function encodedAsciiWord(value: string): string {
  return Array.from(value, (character) => {
    const lower = character.toLowerCase().charCodeAt(0).toString(16);
    const upper = character.toUpperCase().charCodeAt(0).toString(16);
    return `(?:${character}|%${lower}|%${upper})`;
  }).join('');
}

function redactEncodedAssignments(value: string): string {
  return value.replace(
    ENCODED_SENSITIVE_ASSIGNMENT,
    (_match, prefix: string, key: string, separator: string) =>
      `${prefix}${key}${separator}${REDACTION_MARKER}`,
  );
}

function redact(value: string, inputClipped: boolean): string {
  let redacted = redactEncodedAssignments(value)
    .replace(COOKIE_HEADER, (_match, name: string, separator: string) => `${name}${separator}${REDACTION_MARKER}`)
    .replace(
      AUTHORIZATION_HEADER,
      (_match, name: string, separator: string) => `${name}${separator}${REDACTION_MARKER}`,
    )
    .replace(CREDENTIAL_URL, (_match, scheme: string) => `${scheme}${REDACTION_MARKER}@`)
    .replace(BEARER_TOKEN, REDACTION_MARKER)
    .replace(JWT, REDACTION_MARKER)
    .replace(
      SENSITIVE_ASSIGNMENT,
      (_match, name: string, separator: string) => `${name}${separator}${REDACTION_MARKER}`,
    );

  redacted = redactAmbiguousCredentialUrl(redacted, inputClipped);
  return redacted;
}

function escapeControls(value: string): string {
  const flattened = value.replace(/\r\n|\r|\n|\u2028|\u2029/gu, '\\n');
  let escaped = '';
  for (const character of flattened) {
    const code = character.codePointAt(0) ?? 0;
    const isControl =
      code === 0x1b ||
      (code >= 0x00 && code <= 0x08) ||
      code === 0x0b ||
      code === 0x0c ||
      (code >= 0x0e && code <= 0x1a) ||
      (code >= 0x1c && code <= 0x1f) ||
      (code >= 0x7f && code <= 0x9f);
    escaped += isControl ? `\\u${code.toString(16).padStart(4, '0')}` : character;
  }
  return escaped;
}

function truncateCodePoints(value: string, maximum: number, forceMarker = false): SanitizedString {
  const points = Array.from(value);
  if (!forceMarker && points.length <= maximum) {
    return { value, truncated: false };
  }

  const marker = Array.from(TRUNCATION_MARKER);
  const retained = Math.max(0, maximum - marker.length);
  return {
    value: `${points.slice(0, retained).join('')}${marker.slice(0, maximum - retained).join('')}`,
    truncated: true,
  };
}

function sanitizeString(value: string, limit: { output: number; scan: number }): SanitizedString {
  const inputClipped = value.length > limit.scan;
  const scanned = normalizeUnicode(value.slice(0, limit.scan));
  const safe = escapeControls(redact(scanned, inputClipped));
  return truncateCodePoints(safe, limit.output, inputClipped || Array.from(safe).length > limit.output);
}

function readOwnDataProperty(target: object, key: string, state: SerializationState): PropertyRead {
  if (state.descriptorReads >= MAX_DESCRIPTOR_READS) {
    state.exhausted = true;
    return { status: 'missing' };
  }
  state.descriptorReads++;

  try {
    const descriptor = Object.getOwnPropertyDescriptor(target, key);
    if (!descriptor || !('value' in descriptor)) {
      return { status: 'missing' };
    }
    return { status: 'value', value: descriptor.value };
  } catch {
    return { status: 'failed' };
  }
}

function readDataProperty(target: object, key: string, state: SerializationState): PropertyRead {
  let current: object | null = target;
  const prototypes = new WeakSet<object>();

  for (let depth = 0; current && depth <= MAX_PROTOTYPE_DEPTH; depth++) {
    if (prototypes.has(current)) {
      state.exhausted = true;
      return { status: 'missing' };
    }
    prototypes.add(current);

    const value = readOwnDataProperty(current, key, state);
    if (value.status !== 'missing') {
      return value;
    }
    if (depth === MAX_PROTOTYPE_DEPTH) {
      state.exhausted = true;
      break;
    }
    if (state.prototypeReads >= MAX_PROTOTYPE_READS) {
      state.exhausted = true;
      break;
    }
    state.prototypeReads++;
    try {
      current = Object.getPrototypeOf(current);
    } catch {
      return { status: 'failed' };
    }
  }

  return { status: 'missing' };
}

function readNestedDataProperty(
  target: object,
  parent: string,
  child: string,
  state: SerializationState,
): PropertyRead {
  const parentValue = readOwnDataProperty(target, parent, state);
  if (parentValue.status !== 'value' || !isObject(parentValue.value)) {
    return parentValue.status === 'failed' ? parentValue : { status: 'missing' };
  }
  return readOwnDataProperty(parentValue.value, child, state);
}

function isObject(value: unknown): value is object {
  return (typeof value === 'object' && value !== null) || typeof value === 'function';
}

function readOptions(
  options: Readonly<SerializeErrorOptions> | undefined,
  state: SerializationState,
): SafeOptions {
  const defaults = { includeStack: false, includeOrigin: false };
  if (!isObject(options)) {
    return defaults;
  }

  const includeStack = readOwnDataProperty(options, 'includeStack', state);
  const includeOrigin = readOwnDataProperty(options, 'includeOrigin', state);
  return {
    includeStack: includeStack.status === 'value' && includeStack.value === true,
    includeOrigin: includeOrigin.status === 'value' && includeOrigin.value === true,
  };
}

function primitiveMessage(value: unknown): string {
  switch (typeof value) {
    case 'string':
      return value;
    case 'number':
      return Number.isFinite(value) ? `${value}` : `Non-finite number (${value})`;
    case 'boolean':
      return `${value}`;
    case 'bigint':
      return `${value}n`;
    case 'symbol':
      return 'Thrown value was a symbol';
    case 'undefined':
      return 'Thrown value was undefined';
    case 'function':
      return 'Thrown value was a function';
    default:
      return value === null ? 'Thrown value was null' : 'Unknown thrown value';
  }
}

function serializePrimitive(value: unknown): SerializedError {
  const message = sanitizeString(primitiveMessage(value), LIMITS.message);
  return {
    name: 'NonError',
    message: message.value,
    ...(message.truncated ? { truncated: true } : {}),
  };
}

function validatedStatus(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= 100 && value <= 599 ? value : undefined;
}

function extractStatus(target: object, state: SerializationState): number | undefined {
  const candidates = [
    readOwnDataProperty(target, 'status', state),
    readOwnDataProperty(target, 'statusCode', state),
    readNestedDataProperty(target, 'response', 'status', state),
    readNestedDataProperty(target, 'extra', 'statusCode', state),
  ];
  for (const candidate of candidates) {
    if (candidate.status === 'value') {
      const status = validatedStatus(candidate.value);
      if (status !== undefined) {
        return status;
      }
    }
  }
  return undefined;
}

function extractMethod(target: object, state: SerializationState): SanitizedString | undefined {
  const direct = readOwnDataProperty(target, 'method', state);
  const nested = direct.status === 'value' ? direct : readNestedDataProperty(target, 'config', 'method', state);
  if (nested.status !== 'value' || typeof nested.value !== 'string' || !HTTP_METHOD.test(nested.value)) {
    return undefined;
  }
  return sanitizeString(nested.value.toUpperCase(), LIMITS.method);
}

function extractOrigin(target: object, state: SerializationState): SanitizedString | undefined {
  const url = readNestedDataProperty(target, 'config', 'url', state);
  const baseUrl = readNestedDataProperty(target, 'config', 'baseURL', state);
  if (url.status !== 'value' || typeof url.value !== 'string') {
    return undefined;
  }

  try {
    const parsed =
      baseUrl.status === 'value' && typeof baseUrl.value === 'string'
        ? new URL(url.value, baseUrl.value)
        : new URL(url.value);
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || parsed.origin === 'null') {
      return undefined;
    }
    return sanitizeString(parsed.origin, LIMITS.origin);
  } catch {
    return undefined;
  }
}

function serializeAggregate(
  value: unknown,
  depth: number,
  options: SafeOptions,
  state: SerializationState,
): { errors?: SerializedError[]; truncated: boolean } {
  let isArray = false;
  try {
    isArray = Array.isArray(value);
  } catch {
    return { truncated: true };
  }
  if (!isArray) {
    return { truncated: false };
  }
  const array = value as unknown[];

  const length = readOwnDataProperty(array, 'length', state);
  if (length.status !== 'value' || typeof length.value !== 'number' || !Number.isSafeInteger(length.value)) {
    return { truncated: true };
  }

  const inspected = Math.min(length.value, MAX_AGGREGATE_MEMBERS);
  const errors: SerializedError[] = [];
  let truncated = length.value > MAX_AGGREGATE_MEMBERS;
  for (let index = 0; index < inspected; index++) {
    const member = readOwnDataProperty(array, `${index}`, state);
    if (member.status === 'value') {
      const serialized = serializeNode(member.value, depth + 1, options, state);
      errors.push(serialized);
      truncated ||= serialized.truncated === true;
    } else {
      errors.push({
        name: 'UnavailableError',
        message: '[Aggregate member unavailable]',
        truncated: true,
      });
      truncated = true;
    }
  }

  return { errors: errors.length ? errors : undefined, truncated };
}

function serializeObject(
  target: object,
  depth: number,
  options: SafeOptions,
  state: SerializationState,
): SerializedError {
  if (state.ancestors.has(target)) {
    return { name: 'CircularError', message: '[Circular error reference]', circular: true };
  }
  if (depth > MAX_NESTED_DEPTH || state.nodes >= MAX_ERROR_NODES) {
    state.exhausted = true;
    return { name: 'TruncatedError', message: '[Nested error omitted: limit reached]', truncated: true };
  }

  state.nodes++;
  state.ancestors.add(target);
  try {
    const nameProperty = readDataProperty(target, 'name', state);
    const messageProperty = readOwnDataProperty(target, 'message', state);
    if (nameProperty.status === 'failed' || messageProperty.status === 'failed') {
      return fallback();
    }

    const rawName = nameProperty.status === 'value' && typeof nameProperty.value === 'string'
      ? nameProperty.value
      : messageProperty.status === 'value' && typeof messageProperty.value === 'string'
        ? 'Error'
        : 'UnknownError';
    const rawMessage =
      messageProperty.status === 'value' && typeof messageProperty.value === 'string'
        ? messageProperty.value
        : 'Unknown thrown object';
    const name = sanitizeString(rawName, LIMITS.name);
    const message = sanitizeString(rawMessage, LIMITS.message);
    const output: SerializedError = { name: name.value, message: message.value };
    let truncated = name.truncated || message.truncated || state.exhausted;

    const code = readOwnDataProperty(target, 'code', state);
    if (code.status === 'value') {
      if (typeof code.value === 'string') {
        const sanitized = sanitizeString(code.value, LIMITS.code);
        output.code = sanitized.value;
        truncated ||= sanitized.truncated;
      } else if (typeof code.value === 'number' && Number.isFinite(code.value)) {
        output.code = code.value;
      }
    }

    const status = extractStatus(target, state);
    if (status !== undefined) {
      output.status = status;
    }

    const method = extractMethod(target, state);
    if (method) {
      output.method = method.value;
      truncated ||= method.truncated;
    }

    if (options.includeOrigin) {
      const origin = extractOrigin(target, state);
      if (origin) {
        output.origin = origin.value;
        truncated ||= origin.truncated;
      }
    }

    if (options.includeStack) {
      const stack = readOwnDataProperty(target, 'stack', state);
      if (stack.status === 'value' && typeof stack.value === 'string') {
        const sanitized = sanitizeString(stack.value, LIMITS.stack);
        output.stack = sanitized.value;
        truncated ||= sanitized.truncated;
      }
    }

    const cause = readOwnDataProperty(target, 'cause', state);
    if (cause.status === 'value' && cause.value !== undefined) {
      output.cause = serializeNode(cause.value, depth + 1, options, state);
      truncated ||= output.cause.truncated === true;
    } else if (cause.status === 'failed') {
      truncated = true;
    }

    const aggregate = readOwnDataProperty(target, 'errors', state);
    if (aggregate.status === 'value') {
      const serialized = serializeAggregate(aggregate.value, depth, options, state);
      if (serialized.errors) {
        output.errors = serialized.errors;
      }
      truncated ||= serialized.truncated;
    } else if (aggregate.status === 'failed') {
      truncated = true;
    }

    if (state.exhausted || truncated) {
      output.truncated = true;
    }
    return output;
  } finally {
    state.ancestors.delete(target);
  }
}

function serializeNode(
  value: unknown,
  depth: number,
  options: SafeOptions,
  state: SerializationState,
): SerializedError {
  if (!isObject(value) || typeof value === 'function') {
    if (depth > MAX_NESTED_DEPTH || state.nodes >= MAX_ERROR_NODES) {
      state.exhausted = true;
      return { name: 'TruncatedError', message: '[Nested error omitted: limit reached]', truncated: true };
    }
    state.nodes++;
    return serializePrimitive(value);
  }
  return serializeObject(value, depth, options, state);
}

function collectNodes(root: SerializedError): Array<{ node: SerializedError; depth: number }> {
  const nodes: Array<{ node: SerializedError; depth: number }> = [];
  const queue: Array<{ node: SerializedError; depth: number }> = [{ node: root, depth: 0 }];
  while (queue.length && nodes.length <= MAX_ERROR_NODES) {
    const current = queue.shift();
    if (!current) break;
    nodes.push(current);
    if (current.node.cause) queue.push({ node: current.node.cause, depth: current.depth + 1 });
    current.node.errors?.forEach((error) => queue.push({ node: error, depth: current.depth + 1 }));
  }
  return nodes;
}

function byteLength(value: SerializedError): number {
  return Buffer.byteLength(JSON.stringify(value), 'utf8');
}

function enforceByteLimit(value: SerializedError): SerializedError {
  try {
    for (let reduction = 0; reduction < MAX_REDUCTIONS; reduction++) {
      if (byteLength(value) <= MAX_JSON_BYTES) {
        return value;
      }

      const nodes = collectNodes(value).sort((left, right) => right.depth - left.depth);
      const withStack = nodes.find(({ node }) => node.stack !== undefined);
      if (withStack) {
        delete withStack.node.stack;
        withStack.node.truncated = true;
        continue;
      }

      const withErrors = nodes.find(({ node }) => node.errors?.length);
      if (withErrors?.node.errors) {
        withErrors.node.errors.pop();
        if (!withErrors.node.errors.length) delete withErrors.node.errors;
        withErrors.node.truncated = true;
        continue;
      }

      const withCause = nodes.find(({ node }) => node.cause !== undefined);
      if (withCause) {
        delete withCause.node.cause;
        withCause.node.truncated = true;
        continue;
      }

      const withOrigin = nodes.find(({ node }) => node.origin !== undefined);
      if (withOrigin) {
        delete withOrigin.node.origin;
        withOrigin.node.truncated = true;
        continue;
      }

      const longMessage = nodes.find(({ node }) => Array.from(node.message).length > 64);
      if (longMessage) {
        longMessage.node.message = truncateCodePoints(
          longMessage.node.message,
          Math.max(64, Math.floor(Array.from(longMessage.node.message).length / 2)),
          true,
        ).value;
        longMessage.node.truncated = true;
        continue;
      }

      return fallback();
    }
  } catch {
    return fallback();
  }
  return fallback();
}

/**
 * Converts an unknown thrown value into a bounded, allowlisted JSON-compatible object.
 *
 * Reflection against a Proxy can execute Proxy traps; those failures are caught, but reflection
 * cannot be made side-effect-free for a hostile Proxy. Input-provided getters, conversion methods,
 * toJSON methods, and iterators are never invoked intentionally.
 */
export function serializeError(
  value: unknown,
  options?: Readonly<SerializeErrorOptions>,
): SerializedError {
  try {
    const state: SerializationState = {
      ancestors: new WeakSet(),
      descriptorReads: 0,
      prototypeReads: 0,
      nodes: 0,
      exhausted: false,
    };
    const safeOptions = readOptions(options, state);
    return enforceByteLimit(serializeNode(value, 0, safeOptions, state));
  } catch {
    return fallback();
  }
}

import { types } from 'util';
import * as winston from 'winston';
import { serializeError } from './errorSerializer';

const MESSAGE = Symbol.for('message');
const SPLAT = Symbol.for('splat');
const MAX_SPLAT_ENTRIES = 32;

type PropertyDescriptors = Record<PropertyKey, PropertyDescriptor>;

function ownDataDescriptor(target: object, key: PropertyKey): PropertyDescriptor | undefined {
  try {
    const descriptor = Object.getOwnPropertyDescriptor(target, key);
    return descriptor && 'value' in descriptor ? descriptor : undefined;
  } catch {
    return undefined;
  }
}

function isSupportedError(value: unknown): value is Error {
  try {
    return types.isNativeError(value);
  } catch {
    return false;
  }
}

function referencesError(value: unknown, error: Error): boolean {
  if (value === error) {
    return true;
  }
  if ((typeof value !== 'object' || value === null) && typeof value !== 'function') {
    return false;
  }

  return ownDataDescriptor(value, 'error')?.value === error;
}

/**
 * Removes only SPLAT entries that are confirmed to retain the normalized Error.
 * Winston creates a short, ordinary array for supported structured metadata calls.
 * Refuse unusual or accessor-backed arrays instead of inspecting them unsafely.
 */
function removeRawErrorSplat(descriptors: PropertyDescriptors, error: Error): boolean {
  const splat = descriptors[SPLAT];
  if (!splat || !('value' in splat)) {
    return true;
  }
  if (splat.value === error) {
    delete descriptors[SPLAT];
    return true;
  }

  let isArray = false;
  try {
    isArray = Array.isArray(splat.value);
  } catch {
    return false;
  }
  if (!isArray) {
    return false;
  }

  const length = ownDataDescriptor(splat.value, 'length')?.value;
  if (!Number.isSafeInteger(length) || length < 0 || length > MAX_SPLAT_ENTRIES) {
    return false;
  }

  const retained: unknown[] = [];
  let removed = false;
  for (let index = 0; index < length; index++) {
    const item = ownDataDescriptor(splat.value, String(index));
    if (!item || !('value' in item)) {
      return false;
    }
    if (referencesError(item.value, error)) {
      removed = true;
    } else {
      retained.push(item.value);
    }
  }

  if (removed) {
    if (retained.length) {
      descriptors[SPLAT] = { ...splat, value: retained };
    } else {
      delete descriptors[SPLAT];
    }
  }
  return true;
}

function cloneDescriptors(info: object): PropertyDescriptors | undefined {
  try {
    return Object.getOwnPropertyDescriptors(info) as PropertyDescriptors;
  } catch {
    return undefined;
  }
}

/**
 * Safely normalizes the `error` field for supported structured Winston calls such as
 * `logger.error('Operation failed.', { error })`.
 *
 * This format deliberately handles only an own, top-level native Error value. It does not
 * traverse arbitrary metadata or protect unsupported primary/secondary Error call shapes.
 * Stack and origin output remain disabled, and the serialized Error retains its 8,192-byte
 * limit. Place this before trace, timestamp, colorize, and simple formats.
 */
export const safeErrorFormat = winston.format((info) => {
  const errorDescriptor = ownDataDescriptor(info, 'error');
  if (!errorDescriptor || !isSupportedError(errorDescriptor.value)) {
    return info;
  }

  const descriptors = cloneDescriptors(info);
  if (!descriptors || !removeRawErrorSplat(descriptors, errorDescriptor.value)) {
    return info;
  }

  descriptors.error = {
    ...errorDescriptor,
    value: serializeError(errorDescriptor.value, { includeStack: false, includeOrigin: false }),
  };
  delete descriptors[MESSAGE];

  try {
    return Object.defineProperties({}, descriptors) as typeof info;
  } catch {
    return info;
  }
});

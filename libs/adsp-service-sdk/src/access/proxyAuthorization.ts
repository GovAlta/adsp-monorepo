import type { Request } from 'express';
import { readFile } from 'fs/promises';
import * as HttpStatusCodes from 'http-status-codes';
import { GoAError } from '../utils';

// The ADSP proxy removes this header from every request. It sets it, with the value below, only on a request from a
// registered application that it authorized (CS-6022). A service can trust it only when the proxy is in front of it.
export const AUTHORIZATION_MODE_HEADER = 'x-adsp-authorization-mode';
export const REGISTERED_AUTHORIZATION_MODE = 'registered';

// Deployments mount the pod's labels here with a Downward API volume. The kubelet updates the file when the labels
// change, so a pod set back to unlocked stops trusting the marker without a restart.
export const POD_LABELS_PATH = '/etc/podinfo/labels';
const LOCKED_LABEL_LINE = 'adsp-proxy-lock="on"';
const LOCK_CACHE_MS = 5000;

export class InvalidAuthorizationModeError extends GoAError {
  constructor() {
    super(`Request has an invalid ${AUTHORIZATION_MODE_HEADER} header.`, { statusCode: HttpStatusCodes.BAD_REQUEST });

    Object.setPrototypeOf(this, InvalidAuthorizationModeError.prototype);
  }
}

/**
 * Returns a function that tells whether the ADSP proxy authorized a request for a registered application.
 * The marker counts only on a locked pod, which only the proxy can reach. Elsewhere it is ignored.
 * On a locked pod, a marker with any value other than the registered value is rejected.
 */
export function createProxyAuthorizationReader(podLabelsPath = POD_LABELS_PATH): (req: Request) => Promise<boolean> {
  let locked: Promise<boolean>;
  let readAt = -Infinity;

  function isPodLocked(): Promise<boolean> {
    const now = Date.now();
    if (now - readAt >= LOCK_CACHE_MS) {
      readAt = now;
      locked = readFile(podLabelsPath, 'utf8').then(
        (labels) => labels.split('\n').some((line) => line.trim() === LOCKED_LABEL_LINE),
        () => false,
      );
    }
    return locked;
  }

  return async (req) => {
    const mode = req.headers[AUTHORIZATION_MODE_HEADER];
    if (mode === undefined || !(await isPodLocked())) {
      return false;
    }
    if (mode !== REGISTERED_AUTHORIZATION_MODE) {
      throw new InvalidAuthorizationModeError();
    }
    return true;
  };
}

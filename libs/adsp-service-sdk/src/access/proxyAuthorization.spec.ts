import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import type { Request } from 'express';
import {
  AUTHORIZATION_MODE_HEADER,
  createProxyAuthorizationReader,
  InvalidAuthorizationModeError,
  REGISTERED_AUTHORIZATION_MODE,
} from './proxyAuthorization';

describe('createProxyAuthorizationReader', () => {
  let directory: string;
  let labelsPath: string;

  function requestWith(headers: Record<string, string | string[]>): Request {
    return { headers } as unknown as Request;
  }

  function writeLabels(...lines: string[]) {
    writeFileSync(labelsPath, lines.join('\n'));
  }

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'pod-labels-'));
    labelsPath = join(directory, 'labels');
  });

  afterEach(() => {
    jest.restoreAllMocks();
    rmSync(directory, { recursive: true, force: true });
  });

  it('is proxy-authorized for the registered marker on a locked pod', async () => {
    writeLabels('adsp-proxy-lock="on"', 'app="file-service"');
    const isProxyAuthorized = createProxyAuthorizationReader(labelsPath);

    await expect(
      isProxyAuthorized(requestWith({ [AUTHORIZATION_MODE_HEADER]: REGISTERED_AUTHORIZATION_MODE })),
    ).resolves.toBe(true);
  });

  it('is not proxy-authorized without the marker', async () => {
    writeLabels('adsp-proxy-lock="on"');
    const isProxyAuthorized = createProxyAuthorizationReader(labelsPath);

    await expect(isProxyAuthorized(requestWith({}))).resolves.toBe(false);
  });

  it.each([
    ['the lock label is off', ['adsp-proxy-lock="off"']],
    ['the lock label is missing', ['app="file-service"']],
  ])('ignores the marker when %s', async (_, lines) => {
    writeLabels(...lines);
    const isProxyAuthorized = createProxyAuthorizationReader(labelsPath);

    await expect(
      isProxyAuthorized(requestWith({ [AUTHORIZATION_MODE_HEADER]: REGISTERED_AUTHORIZATION_MODE })),
    ).resolves.toBe(false);
  });

  it('ignores the marker when the pod labels file does not exist', async () => {
    const isProxyAuthorized = createProxyAuthorizationReader(labelsPath);

    await expect(
      isProxyAuthorized(requestWith({ [AUTHORIZATION_MODE_HEADER]: REGISTERED_AUTHORIZATION_MODE })),
    ).resolves.toBe(false);
  });

  it('ignores a malformed marker on an unlocked pod', async () => {
    writeLabels('adsp-proxy-lock="off"');
    const isProxyAuthorized = createProxyAuthorizationReader(labelsPath);

    await expect(isProxyAuthorized(requestWith({ [AUTHORIZATION_MODE_HEADER]: 'unknown' }))).resolves.toBe(false);
  });

  it.each([
    ['an unknown value', 'unknown'],
    ['an empty value', ''],
    ['a duplicate header', 'registered, registered'],
    ['a different case', 'Registered'],
    ['an array value', ['registered', 'registered']],
  ])('rejects %s on a locked pod', async (_, value) => {
    writeLabels('adsp-proxy-lock="on"');
    const isProxyAuthorized = createProxyAuthorizationReader(labelsPath);

    await expect(isProxyAuthorized(requestWith({ [AUTHORIZATION_MODE_HEADER]: value }))).rejects.toBeInstanceOf(
      InvalidAuthorizationModeError,
    );
  });

  it('reads the pod labels again after the cache expires', async () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(0);
    writeLabels('adsp-proxy-lock="on"');
    const isProxyAuthorized = createProxyAuthorizationReader(labelsPath);
    const request = requestWith({ [AUTHORIZATION_MODE_HEADER]: REGISTERED_AUTHORIZATION_MODE });
    await expect(isProxyAuthorized(request)).resolves.toBe(true);

    writeLabels('adsp-proxy-lock="off"');
    now.mockReturnValue(4999);
    await expect(isProxyAuthorized(request)).resolves.toBe(true);

    now.mockReturnValue(5000);
    await expect(isProxyAuthorized(request)).resolves.toBe(false);
  });
});

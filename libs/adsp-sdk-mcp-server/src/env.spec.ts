import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { readEnv } from './env';

describe('readEnv', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'mcp-env-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('returns the base env when there is no .env file', () => {
    const base = { PORT: '3000' };

    expect(readEnv(join(dir, '.env'), base)).toBe(base);
  });

  it('prefers .env values and falls back to the base env for the rest', () => {
    const file = join(dir, '.env');
    writeFileSync(file, '# comment\nPORT=3970\nMCP_TRANSPORT=http\n');

    expect(readEnv(file, { PORT: '3000', CORS_ORIGIN: '*' })).toEqual({
      PORT: '3970',
      MCP_TRANSPORT: 'http',
      CORS_ORIGIN: '*',
    });
  });

  it('falls back to the base env when a .env value is empty', () => {
    const file = join(dir, '.env');
    writeFileSync(file, 'PORT=\n');

    expect(readEnv(file, { PORT: '3000' })).toEqual({ PORT: '3000' });
  });

  it('writes nothing to stdout, which carries the stdio transport', () => {
    const stdout = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);

    readEnv(undefined, { EXISTING: 'value' });

    expect([stdout.mock.calls.length, log.mock.calls.length]).toEqual([0, 0]);
    stdout.mockRestore();
    log.mockRestore();
  });
});

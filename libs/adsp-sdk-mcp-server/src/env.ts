import { existsSync, readFileSync } from 'fs';
import { resolve } from 'path';
import { parseEnv } from 'util';

// The second path covers the built server run from the workspace root; the build doesn't copy .env.
const ENV_FILES = [resolve(__dirname, '..', '.env'), resolve(process.cwd(), 'libs', 'adsp-sdk-mcp-server', '.env')];

let cached: NodeJS.ProcessEnv | undefined;

/** process.env overlaid with the non-empty values from the package's .env file, when there is one. */
export function readEnv(file = ENV_FILES.find(existsSync), base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  if (!file || !existsSync(file)) {
    console.log(`did not found file...`);
    return base;
  }
  console.log(`found file...`);
  const fromFile = Object.entries(parseEnv(readFileSync(file, 'utf8'))).filter(([, value]) => value?.trim());
  return { ...base, ...Object.fromEntries(fromFile) };
}

export function runtimeEnv(): NodeJS.ProcessEnv {
  cached ??= readEnv();
  return cached;
}

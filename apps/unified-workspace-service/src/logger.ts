import * as winston from 'winston';
import { environment } from './environments/environment';

const MESSAGE = Symbol.for('message');
const JWT = /eyJ[\w-]+\.[\w-]+\.[\w-]*/g;

// Runs on the written line, so tokens in messages and metadata are both masked.
export const redactTokens = winston.format((info) => {
  const line = info[MESSAGE];
  if (typeof line === 'string') {
    info[MESSAGE] = line.replace(JWT, '[redacted token]');
  }
  return info;
});

// Formatted like core-common's createLogger, which brings in the service SDK; that doesn't compile under this app's
// strict settings.
export const logger = winston.createLogger({
  level: environment.LOG_LEVEL,
  format: winston.format.combine(winston.format.timestamp(), winston.format.simple(), redactTokens()),
  defaultMeta: { service: 'unified-workspace-service' },
  transports: [new winston.transports.Console()],
});

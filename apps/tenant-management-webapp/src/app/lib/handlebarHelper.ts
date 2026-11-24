import * as handlebars from 'handlebars';
import { DateTime } from 'luxon';
const TIME_ZONE = 'America/Edmonton';

/** Formats an ISO date or Date in Alberta time, as the platform's template services do. */
export function formatDate(value: unknown, { hash = {} }: { hash: Record<string, string> }): unknown {
  try {
    if (value instanceof Date) {
      value = DateTime.fromJSDate(value)
        .setZone(TIME_ZONE)
        .toFormat(hash.format || 'ff ZZZZ');
    } else if (typeof value === 'string') {
      value = DateTime.fromISO(value)
        .setZone(TIME_ZONE)
        .toFormat(hash.format || 'ff ZZZZ');
    }
  } catch {
    // If this fails, then just fallback to default.
  }
  return value;
}

handlebars.registerHelper('formatDate', formatDate);

export const generateMessage = (template, data) => {
  return handlebars.compile(template || '')(data);
};

import { adspId, type ServiceDirectory, type TokenProvider } from '@abgov/adsp-service-sdk';
import axios from 'axios';
import { isDeepStrictEqual } from 'util';
import type { JobTarget } from './types';

/** The fields of each template that an agent edits, compared to tell whether the template changed. */
export const TEMPLATE_FIELDS: Record<'pdf-template' | 'notification-template', string[]> = {
  'pdf-template': ['template', 'header', 'footer', 'additionalStyles', 'variables'],
  'notification-template': ['subject', 'title', 'subtitle', 'body'],
};

export function hasDraft(target: JobTarget): target is JobTarget & { type: keyof typeof TEMPLATE_FIELDS } {
  return target.type in TEMPLATE_FIELDS;
}

/** The template fields that differ, so a draft shows what an agent changed, and a live template whether it moved on. */
export function changedTemplateFields(
  target: JobTarget,
  base: Record<string, unknown> = {},
  current: Record<string, unknown> = {},
): string[] {
  if (!hasDraft(target)) {
    return [];
  }
  return TEMPLATE_FIELDS[target.type].filter((field) => !isDeepStrictEqual(base[field] ?? '', current[field] ?? ''));
}

/** Reads and writes the live templates a queued request works on. */
export interface TemplateStore {
  read(tenantId: string, target: JobTarget, context: Record<string, unknown>): Promise<Record<string, unknown>>;
  write(
    tenantId: string,
    target: JobTarget,
    context: Record<string, unknown>,
    fields: Record<string, unknown>,
  ): Promise<void>;
}

const PDF_CONFIGURATION = 'v2/configuration/platform/pdf-service';
const NOTIFICATION_CONFIGURATION = 'v2/configuration/platform/notification-service';

interface NotificationEvent {
  namespace?: string;
  name?: string;
  templates?: Record<string, Record<string, unknown>>;
}

function notificationEventOf(context: Record<string, unknown>) {
  const typeId = context.notificationTypeId as string;
  const [namespace, name] = String(context.notificationType ?? '').split(':');
  return { typeId, namespace, name };
}

export function createTemplateStore({
  directory,
  tokenProvider,
}: {
  directory: ServiceDirectory;
  tokenProvider: TokenProvider;
}): TemplateStore {
  const request = async (path: string) => {
    const configurationServiceUrl = await directory.getServiceUrl(adspId`urn:ads:platform:configuration-service:v2`);
    return {
      url: new URL(path, configurationServiceUrl).href,
      headers: { Authorization: `Bearer ${await tokenProvider.getAccessToken()}` },
    };
  };

  const readConfiguration = async (path: string, tenantId: string) => {
    const { url, headers } = await request(path);
    const { data } = await axios.get(url, { params: { tenantId }, headers });
    return (data?.latest?.configuration ?? {}) as Record<string, unknown>;
  };

  const patchConfiguration = async (path: string, tenantId: string, update: Record<string, unknown>) => {
    const { url, headers } = await request(path);
    await axios.patch(url, { operation: 'UPDATE', update }, { params: { tenantId }, headers });
  };

  const findNotificationEvent = (configuration: Record<string, unknown>, context: Record<string, unknown>) => {
    const { typeId, namespace, name } = notificationEventOf(context);
    const type = configuration[typeId] as { events?: NotificationEvent[] } | undefined;
    const events = type?.events ?? [];
    const index = events.findIndex((event) => event.namespace === namespace && event.name === name);
    if (index < 0) {
      throw new Error(`The email template for ${namespace}:${name} no longer exists.`);
    }
    return { typeId, type, events, index };
  };

  return {
    async read(tenantId, target, context) {
      if (target.type === 'pdf-template') {
        const definition = (await readConfiguration(PDF_CONFIGURATION, tenantId))[target.id];
        if (!definition) {
          throw new Error(`The PDF template ${target.id} no longer exists.`);
        }
        return definition as Record<string, unknown>;
      }

      const { events, index } = findNotificationEvent(await readConfiguration(NOTIFICATION_CONFIGURATION, tenantId), context);
      return { ...(events[index].templates?.email ?? {}) };
    },

    async write(tenantId, target, context, fields) {
      if (target.type === 'pdf-template') {
        const definition = (await readConfiguration(PDF_CONFIGURATION, tenantId))[target.id] as Record<string, unknown>;
        if (!definition) {
          throw new Error(`The PDF template ${target.id} no longer exists.`);
        }
        await patchConfiguration(PDF_CONFIGURATION, tenantId, {
          [target.id]: { ...definition, ...pick(fields, TEMPLATE_FIELDS['pdf-template']), id: target.id },
        });
        return;
      }

      const { typeId, type, events, index } = findNotificationEvent(
        await readConfiguration(NOTIFICATION_CONFIGURATION, tenantId),
        context,
      );
      const event = events[index];
      const updatedEvents = [...events];
      updatedEvents[index] = {
        ...event,
        templates: {
          ...(event.templates ?? {}),
          email: { ...(event.templates?.email ?? {}), ...pick(fields, TEMPLATE_FIELDS['notification-template']) },
        },
      };
      await patchConfiguration(NOTIFICATION_CONFIGURATION, tenantId, { [typeId]: { ...type, events: updatedEvents } });
    },
  };
}

function pick(fields: Record<string, unknown>, names: string[]): Record<string, unknown> {
  return Object.fromEntries(names.filter((name) => fields[name] !== undefined).map((name) => [name, fields[name]]));
}

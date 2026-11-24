import {
  FORM_GENERATION_AGENT_ID,
  NOTIFICATION_TEMPLATE_AGENT_ID,
  PDF_GENERATION_AGENT_ID,
} from '../model/executionLimits';
import type { JobTarget } from './types';

function stringOf(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined;
}

/**
 * What a request works on, from the context its editor sends: the form definition, PDF template, or email template of
 * a notification event. Undefined for other agents, or a request without one, which then cannot be queued.
 */
export function targetOf(agentId: string, context: Record<string, unknown> = {}): JobTarget | undefined {
  const name = stringOf(context.targetName);
  switch (agentId) {
    case FORM_GENERATION_AGENT_ID: {
      const id = stringOf(context.formDefinitionId);
      return id ? { type: 'form', id, name } : undefined;
    }
    case PDF_GENERATION_AGENT_ID: {
      const id = stringOf(context.pdfDefinitionId);
      return id ? { type: 'pdf-template', id, name } : undefined;
    }
    case NOTIFICATION_TEMPLATE_AGENT_ID: {
      const typeId = stringOf(context.notificationTypeId);
      const event = stringOf(context.notificationType);
      return typeId && event ? { type: 'notification-template', id: `${typeId}:${event}`, name: name ?? event } : undefined;
    }
    default:
      return undefined;
  }
}

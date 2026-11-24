import { AdspId } from '@abgov/adsp-service-sdk';
import { FORM_GENERATION_AGENT_ID } from '../model/executionLimits';
import { targetOf } from './target';
import type { JobTarget, QueueSettings } from './types';

// Rough sizes: about 4 characters to a token, and what a model is charged for an image.
const CHARACTERS_PER_TOKEN = 4;
const TOKENS_PER_IMAGE = 1500;
// A form build costs a planning call and then about one call per page, each carrying the chat agent's long
// instructions; measured builds used 20-23k tokens a page.
const FORM_BUILD_BASE_TOKENS = 30_000;
const FORM_BUILD_TOKENS_PER_PAGE = 18_000;
const CHARACTERS_PER_PAGE = 2500;

export interface AttachmentSize {
  filename: string;
  characters: number;
  pages?: number;
  images: number;
}

/** Reads how big an attachment is, without AI. */
export type AttachmentReader = (tenantId: AdspId, urn: string) => Promise<AttachmentSize | null>;

export interface SizeCheckInput {
  agentId: string;
  tenantId: AdspId;
  content: unknown[];
  context: Record<string, unknown>;
  /** The agent's usual turn, before anything attached. */
  turnEstimate: number;
}

export interface SizeCheck {
  size: 'small' | 'big';
  estimateTokens: number;
  /** Whether a big request can wait in the queue: the agent supports it and the request names what it works on. */
  queueable: boolean;
  /** Why it is big, in plain words. */
  reason?: string;
  target?: JobTarget;
  attachments: AttachmentSize[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function urnOf(part: unknown): string | undefined {
  if (!isRecord(part)) {
    return undefined;
  }
  const data = part.type === 'file' ? part.data : part.type === 'image' ? part.image : undefined;
  return typeof data === 'string' && AdspId.isAdspId(data) ? data : undefined;
}

function textCharacters(content: unknown[]): number {
  return content.reduce<number>(
    (total, part) => total + (isRecord(part) && typeof part.text === 'string' ? part.text.length : 0),
    0,
  );
}

function formBuildPages(attachment: AttachmentSize): number {
  return attachment.pages ?? Math.ceil(attachment.characters / CHARACTERS_PER_PAGE);
}

const formatTokens = (tokens: number) => `${Math.round(tokens / 10_000) * 10_000}`.replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/**
 * Estimates what a request will cost on the model key, without AI, and whether it is big enough to queue. A form
 * build from a large document is big, as Form AI already treats it; anything else is big over the token threshold.
 */
export async function checkRequestSize(
  { agentId, tenantId, content, context, turnEstimate }: SizeCheckInput,
  settings: QueueSettings,
  readAttachment: AttachmentReader,
): Promise<SizeCheck> {
  const urns = content.map(urnOf).filter(Boolean);
  const attachments = (await Promise.all(urns.map((urn) => readAttachment(tenantId, urn)))).filter(Boolean);
  const target = targetOf(agentId, context);
  const queueable = !!target;

  if (agentId === FORM_GENERATION_AGENT_ID && attachments.length) {
    const pages = attachments.reduce((total, attachment) => total + formBuildPages(attachment), 0);
    const estimateTokens = FORM_BUILD_BASE_TOKENS + pages * FORM_BUILD_TOKENS_PER_PAGE;
    const large = attachments.find(
      (attachment) =>
        (attachment.pages ?? 0) >= settings.autoQueuePages || attachment.characters >= settings.autoQueueCharacters,
    );
    const big = !!large || pages >= settings.autoQueuePages;
    return {
      size: big ? 'big' : 'small',
      estimateTokens,
      queueable,
      reason: big
        ? `Building a form from ${pages === 1 ? 'a 1-page document' : `${pages} pages of documents`} takes about ${formatTokens(estimateTokens)} AI tokens.`
        : undefined,
      target,
      attachments,
    };
  }

  const attachmentTokens = attachments.reduce(
    (total, attachment) => total + attachment.characters / CHARACTERS_PER_TOKEN + attachment.images * TOKENS_PER_IMAGE,
    0,
  );
  const textTokens = (textCharacters(content) + JSON.stringify(context ?? {}).length) / CHARACTERS_PER_TOKEN;
  const estimateTokens = Math.round(turnEstimate + textTokens + attachmentTokens);
  const big = estimateTokens > settings.autoQueueTokens;
  return {
    size: big ? 'big' : 'small',
    estimateTokens,
    queueable,
    reason: big ? `This request takes about ${formatTokens(estimateTokens)} AI tokens.` : undefined,
    target,
    attachments,
  };
}

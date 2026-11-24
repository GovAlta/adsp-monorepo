import { AdspId, ServiceDirectory, TokenProvider } from '@abgov/adsp-service-sdk';
import { convertUint8ArrayToBase64, FilePart, ImagePart, TextPart } from '@ai-sdk/provider-utils'; // clean-code-ignore: RULE-19
import type { CoreUserMessage } from '@mastra/core/llm';
import type { RequestContext } from '@mastra/core/request-context';
import { Logger } from 'winston';
import { FORM_GENERATION_AGENT_ID, NOTIFICATION_TEMPLATE_AGENT_ID } from '../model/executionLimits';
import { BrokerInputProcessor, SOURCE_DOCUMENTS_KEY } from '../types';
import { createFileServiceClient, FileTypeInfo } from '../clients';
import { documentCacheKey, getCachedDocumentExtract } from '../utils/documentCache';
import { buildDocumentOutline, formatDocumentOutline, type DocumentOutline } from '../utils/documentOutline';
import {
  extractDocumentText,
  ExtractedImage,
  DocumentExtractResult,
  isExtractableDocument,
} from '../utils/documentParser';
import {
  DOCUMENT_EXTRACT_CHAR_CAP,
  FORM_GENERATION_MAX_PAGE_IMAGES,
  isLargeFormDocument,
  truncateText,
} from '../utils/documentSize';

// Rendered on its own line so no punctuation is adjacent to the URN token that precedes it.
function formatStorageNote(typeInfo: FileTypeInfo | null): string {
  if (!typeInfo) {
    return '';
  }
  const access = typeInfo.anonymousRead ? 'anonymous read allowed' : 'no anonymous read';
  const retention = !typeInfo.retentionActive
    ? 'no auto-delete'
    : typeInfo.retentionDays
      ? `auto-deletes after ${typeInfo.retentionDays} days`
      : 'auto-deletes per a retention policy';
  return `\nThe file is stored in file type '${typeInfo.name}' (${access}; ${retention}).`;
}

function pushLabeledImageParts(
  parts: Array<TextPart | FilePart | ImagePart>,
  images: ExtractedImage[],
  label: string,
): void {
  for (let i = 0; i < images.length; i++) {
    const image = images[i];
    parts.push({ type: 'text', text: `${label} ${i + 1}:` });
    // SDK declares ImagePart.image as URL but accepts data URI strings at runtime; cast is intentional.
    parts.push({
      type: 'image',
      image: `data:${image.mimeType};base64,${image.data}` as unknown as URL,
      mediaType: image.mimeType,
    });
  }
}

/** How an agent's documents are read; the size check reads them the same way, so the cached result serves both. */
export function documentExtractOptions(agentId: string | undefined) {
  const isFormGeneration = agentId === FORM_GENERATION_AGENT_ID;
  return {
    maxPageImages: isFormGeneration ? FORM_GENERATION_MAX_PAGE_IMAGES : undefined,
    skipPageImagesIf: isFormGeneration
      ? (charCount: number, pageCount?: number) => isLargeFormDocument(charCount, pageCount)
      : undefined,
  };
}

export class FileServiceDownloadProcessor implements BrokerInputProcessor {
  readonly name = 'file-service-download-processor';
  private fileServiceClient: ReturnType<typeof createFileServiceClient>;

  constructor(
    private logger: Logger,
    directory: ServiceDirectory,
    tokenProvider: TokenProvider,
  ) {
    this.fileServiceClient = createFileServiceClient({ logger, directory, tokenProvider });
  }

  async processInput(
    requestContext: RequestContext<Record<string, unknown>>,
    input: CoreUserMessage | CoreUserMessage[],
  ): Promise<CoreUserMessage | CoreUserMessage[]> {
    const tenantId = requestContext.get<'tenantId', AdspId>('tenantId');
    const agentId = requestContext.get('agentId') as string | undefined;

    const messages = Array.isArray(input) ? input : [input];
    for (const message of messages) {
      if (Array.isArray(message.content)) {
        const processed = [];
        for (const content of message.content) {
          switch (content.type) {
            case 'file':
            case 'image': {
              const updated = await this.processContentData(tenantId, content, agentId, requestContext);
              if (updated) {
                processed.push(...updated);
              }
              break;
            }
            default:
              processed.push(content);
              break;
          }
        }
        message.content = processed;
      }
    }

    return input;
  }

  private async processContentData(
    tenantId: AdspId,
    content: Partial<FilePart> | ImagePart,
    agentId: string | undefined,
    requestContext: RequestContext<Record<string, unknown>>,
  ): Promise<Array<TextPart | FilePart | ImagePart> | undefined> {
    const data = content.type === 'file' ? content.data : content.image;
    if (typeof data === 'string' && AdspId.isAdspId(data)) {
      const resourceId = AdspId.parse(data);
      if (resourceId.type === 'resource' && resourceId.service === 'file-service') {
        const { rawData, mediaType, url, urn, filename, typeName } = await this.getFile(tenantId, resourceId);

        // Storage details let the agent warn the user when a file's type cannot render in
        // generated PDFs (no anonymous read) or will be auto-deleted by a retention rule.
        // Started here so the lookup runs concurrently with document extraction below.
        const typeInfoPromise = typeName
          ? this.fileServiceClient.getFileTypeInfo(tenantId, typeName)
          : Promise.resolve(null);

        // For PDF/DOCX documents, extract text and send only text parts.
        // Most LLMs don't support binary document file parts (e.g. application/pdf),
        // so we replace the file part with extracted text content.
        const isExtractable = isExtractableDocument(mediaType, filename);

        if (isExtractable) {
          const extractedParts = await this.extractDocumentParts(
            tenantId,
            resourceId,
            rawData,
            mediaType,
            filename,
            urn,
            agentId,
            typeInfoPromise,
            requestContext,
          );
          if (extractedParts) {
            return extractedParts;
          }
        }

        // For images and non-extractable files, send the base64 data as before.
        const storageNote = formatStorageNote(await typeInfoPromise);
        const dataUrl = url ?? `data:${mediaType};base64,${convertUint8ArrayToBase64(rawData)}`;
        return [
          content.type === 'file'
            ? { type: 'file', data: dataUrl, mediaType, filename }
            : { type: 'image', image: dataUrl, mediaType },
          {
            type: 'text',
            text: `Provided file or image has filename '${filename}' and file service URN of: ${urn}${storageNote}`,
          },
        ];
      }
    }
    return;
  }

  private async extractDocumentParts(
    tenantId: AdspId,
    resourceId: AdspId,
    rawData: Uint8Array,
    mediaType: string,
    filename: string,
    urn: string,
    agentId: string | undefined,
    typeInfoPromise: Promise<FileTypeInfo | null>,
    requestContext: RequestContext<Record<string, unknown>>,
  ): Promise<Array<TextPart | FilePart | ImagePart> | undefined> {
    try {
      const isFormGeneration = agentId === FORM_GENERATION_AGENT_ID;
      const extracted = await getCachedDocumentExtract(
        documentCacheKey(tenantId?.toString(), fileIdFromResource(resourceId)),
        async () => {
          const result = await extractDocumentText(
            rawData,
            mediaType,
            filename,
            this.logger,
            documentExtractOptions(agentId),
          );
          return result ?? { text: '' };
        },
      );
      const storageNote = formatStorageNote(await typeInfoPromise);

      if (isFormGeneration && extracted) {
        const outline = buildDocumentOutline(extracted, filename, urn);
        recordSourceDocument(requestContext, outline);

        if (isLargeFormDocument(extracted.text?.length ?? 0, extracted.pageCount)) {
          return [{ type: 'text', text: formatDocumentOutline(outline, storageNote) }];
        }
      }

      // Scanned PDF: no text layer was found. Send the raw bytes as a file part so
      // Mastra can route it to a native document block (Anthropic) or file format
      // (OpenAI-compatible) rather than falling through to the generic file fallback.
      if (extracted?.scanned) {
        return [
          { type: 'file' as const, data: rawData, mediaType, filename },
          {
            type: 'text' as const,
            text:
              `Provided document '${filename}' is a scanned PDF with no text layer. ` +
              `The raw document is provided for direct reading. File service URN: ${urn}${storageNote}`,
          },
        ];
      }

      return buildExtractedDocumentParts(
        agentId === NOTIFICATION_TEMPLATE_AGENT_ID ? capDocumentText(extracted) : extracted,
        filename,
        urn,
        storageNote,
      );
    } catch (err) {
      this.logger.warn(
        `Failed to extract text from document '${filename}': ${err instanceof Error ? err.message : String(err)}`,
        {
          context: 'FileServiceDownloadProcessor',
          tenant: tenantId?.toString(),
        },
      );
      return undefined;
    }
  }

  private async getFile(tenantId: AdspId, resourceId: AdspId) {
    const { data, metadata } = await this.fileServiceClient.getFileAndMetadata(tenantId, resourceId);

    this.logger.info(`File downloaded by agent: ${resourceId}`, {
      context: 'FileServiceDownloadProcessor',
      tenant: tenantId?.toString(),
    });

    const isExtractable = isExtractableDocument(metadata.mimeType, metadata.filename);
    return {
      rawData: data,
      url: isExtractable ? undefined : `data:${metadata.mimeType};base64,${convertUint8ArrayToBase64(data)}`,
      mediaType: metadata.mimeType,
      filename: metadata.filename,
      urn: metadata.urn,
      typeName: metadata.typeName,
    };
  }
}

function recordSourceDocument(requestContext: RequestContext<Record<string, unknown>>, outline: DocumentOutline): void {
  const existing = requestContext.get(SOURCE_DOCUMENTS_KEY);
  const documents = Array.isArray(existing) ? (existing as DocumentOutline[]) : [];
  if (documents.some((document) => document.urn === outline.urn)) {
    return;
  }

  requestContext.set(SOURCE_DOCUMENTS_KEY, [...documents, outline]);
}

function buildExtractedDocumentParts(
  extracted: DocumentExtractResult | null,
  filename: string,
  urn: string,
  storageNote: string,
): Array<TextPart | FilePart | ImagePart> | undefined {
  if (extracted?.text) {
    return buildTextDocumentParts(extracted, filename, urn, storageNote);
  }

  if (extracted?.xfaForm) {
    return [
      {
        type: 'text',
        text: `Provided document '${filename}' (file service URN: ${urn}) is an XFA-based PDF form (created with Adobe LiveCycle Designer). The form content could not be extracted automatically. Please ask the user to describe the form fields, or provide a DOCX/standard PDF version of the form requirements instead.`,
      },
    ];
  }

  return undefined;
}

/**
 * Keeps the start of a long document, as the document tool does, for an agent that only needs an attachment's gist:
 * the extracted text stays in the thread and goes to the model again with later messages.
 */
function capDocumentText(extracted: DocumentExtractResult | null): DocumentExtractResult | null {
  if (!extracted?.text) {
    return extracted;
  }
  const capped = truncateText(extracted.text, DOCUMENT_EXTRACT_CHAR_CAP);
  return capped.truncated
    ? { ...extracted, text: `${capped.text}\n\n[Only the first ${DOCUMENT_EXTRACT_CHAR_CAP} characters are shown.]` }
    : extracted;
}

function buildTextDocumentParts(
  extracted: DocumentExtractResult,
  filename: string,
  urn: string,
  storageNote: string,
): Array<TextPart | FilePart | ImagePart> {
  const prefix = extracted.xfaForm
    ? `Provided document '${filename}' (file service URN: ${urn}) is an XFA-based PDF form (created with Adobe LiveCycle Designer). The form structure was extracted from the embedded XML:${storageNote}`
    : `Provided document has filename '${filename}' and file service URN of: ${urn}${storageNote}`;
  const contentLabel = extracted.format === 'html' ? 'Extracted HTML content' : 'Extracted text content';
  const parts: Array<TextPart | FilePart | ImagePart> = [
    { type: 'text', text: prefix },
    { type: 'text', text: `${contentLabel} from '${filename}':\n\n${extracted.text}` },
  ];
  appendDocumentImages(parts, extracted);
  return parts;
}

export function fileIdFromResource(resourceId: AdspId): string {
  const resource = resourceId.resource ?? resourceId.toString();
  const parts = resource.split('/').filter(Boolean);
  return parts[parts.length - 1] || resource;
}

function appendDocumentImages(parts: Array<TextPart | FilePart | ImagePart>, extracted: DocumentExtractResult): void {
  if (extracted.images?.length) {
    parts.push({
      type: 'text',
      text: `The document contains ${extracted.images.length} embedded diagram(s). Each [DIAGRAM_N] marker in the HTML above shows where diagram N appears in the document. Reproduce each diagram in HTML/CSS at its marker position. The diagrams are provided as vision images below:`,
    });
    pushLabeledImageParts(parts, extracted.images, 'Diagram');
  }

  if (extracted.pageImages?.length) {
    const totalPages = extracted.pageCount ?? extracted.pageImages.length;
    const coverageNote =
      totalPages > extracted.pageImages.length
        ? ` (first ${extracted.pageImages.length} of ${totalPages} pages; describe to the user that remaining pages were not rendered)`
        : '';
    parts.push({
      type: 'text',
      text: `Full-page visual renders of the document${coverageNote} are provided below. Use them as the visual design reference for page orientation, margins, columns, layout regions, colors, fonts, field placement, and logos. Use the extracted text above for accurate text content:`,
    });
    pushLabeledImageParts(parts, extracted.pageImages, 'Page');
  }
}

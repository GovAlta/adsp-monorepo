import { AdspId } from '@abgov/adsp-service-sdk';
import type { Logger } from 'winston';
import type { IFileServiceClient } from '../clients';
import { documentExtractOptions, fileIdFromResource } from '../processors/file';
import { documentCacheKey, getCachedDocumentExtract } from '../utils/documentCache';
import { extractDocumentText, isExtractableDocument } from '../utils/documentParser';
import type { AttachmentReader } from './sizeCheck';

/** Reads attachments the way the agent will, so a document read here is in the cache when the message runs. */
export function createAttachmentReader(
  logger: Logger,
  fileServiceClient: Pick<IFileServiceClient, 'getFileAndMetadata'>,
  agentId: string,
): AttachmentReader {
  return async (tenantId, urn) => {
    try {
      const resourceId = AdspId.parse(urn);
      if (resourceId.type !== 'resource' || resourceId.service !== 'file-service') {
        return null;
      }

      const { data, metadata } = await fileServiceClient.getFileAndMetadata(tenantId, resourceId);
      if (!isExtractableDocument(metadata.mimeType, metadata.filename)) {
        const image = metadata.mimeType?.startsWith('image/');
        return { filename: metadata.filename, characters: image ? 0 : data.length, images: image ? 1 : 0 };
      }

      const extracted = await getCachedDocumentExtract(
        documentCacheKey(tenantId?.toString(), fileIdFromResource(resourceId)),
        async () =>
          (await extractDocumentText(
            data,
            metadata.mimeType,
            metadata.filename,
            logger,
            documentExtractOptions(agentId),
          )) ?? { text: '' },
      );
      return {
        filename: metadata.filename,
        characters: extracted?.text?.length ?? 0,
        pages: extracted?.pageCount,
        images: (extracted?.images?.length ?? 0) + (extracted?.pageImages?.length ?? 0),
      };
    } catch (err) {
      // An attachment that can't be read is left out of the estimate; the agent reports it when the message runs.
      logger.warn(`Unable to read attachment ${urn} for the size check: ${err instanceof Error ? err.message : err}`, {
        context: 'RequestSizeCheck',
        tenant: tenantId?.toString(),
      });
      return null;
    }
  };
}

import { cloneDeep, set } from 'lodash';

// Same file type the form app uses for form attachments; form-service registers it for every tenant.
export const FORM_SUPPORTING_DOCS_FILE_TYPE = 'form-supporting-documents';

type UploadResult = { uploadedFile?: { urn?: string } };

/**
 * Multi-file controls upload to an indexed path (e.g. `documents.0`), but read their uploaded files
 * back from the array's root path (`documents`). Store uploads under the root, as the form app does.
 */
export const toFilePropertyId = (propertyId: string): string => propertyId?.replace(/(\.\d+|\[\d+\])$/, '');

/**
 * Writes an uploaded multi-file URN into the preview data at its indexed path. The control only lists
 * files already referenced by its data, so without this every upload after the first would be dropped.
 * Single-file paths are left to the control, which sets its own value.
 */
export const addUploadedFileToData = (data: unknown, propertyId: string, urn: string): unknown => {
  if (!urn || toFilePropertyId(propertyId) === propertyId) {
    return data;
  }
  const next = cloneDeep((data ?? {}) as object);
  set(next, propertyId, urn);
  return next;
};

/**
 * Uploads a preview file under its root property id, then records the URN in the preview data.
 * Failures are already reported by the upload action, so they are swallowed here.
 */
export const uploadPreviewFile = async (
  upload: (fileInfo: { file: File; type: string; propertyId: string }) => Promise<UploadResult>,
  updateData: (update: (current: unknown) => unknown) => void,
  file: File,
  type: string,
  propertyId: string,
): Promise<void> => {
  try {
    const { uploadedFile } = await upload({ file, type, propertyId: toFilePropertyId(propertyId) });
    updateData((current) => addUploadedFileToData(current, propertyId, uploadedFile?.urn));
  } catch {
    // The upload action already shows the error notification.
  }
};

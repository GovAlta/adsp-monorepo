import {
  addUploadedFileToData,
  FORM_SUPPORTING_DOCS_FILE_TYPE,
  toFilePropertyId,
  uploadPreviewFile,
} from './filePropertyId';

describe('toFilePropertyId', () => {
  it('keeps a single-file property id unchanged', () => {
    expect(toFilePropertyId('supportingDocument')).toBe('supportingDocument');
  });

  it('strips a trailing dot index from a multi-file upload path', () => {
    expect(toFilePropertyId('documents.2')).toBe('documents');
  });

  it('strips a trailing bracket index from a multi-file upload path', () => {
    expect(toFilePropertyId('documents[0]')).toBe('documents');
  });

  it('only strips the last index of a nested path', () => {
    expect(toFilePropertyId('applicants.1.documents.0')).toBe('applicants.1.documents');
  });
});

describe('addUploadedFileToData', () => {
  it('appends a multi-file upload at its index without mutating the original data', () => {
    const data = { name: 'Bob', documents: ['urn:a'] };

    const result = addUploadedFileToData(data, 'documents.1', 'urn:b');

    expect(result).toEqual({ name: 'Bob', documents: ['urn:a', 'urn:b'] });
    expect(data.documents).toEqual(['urn:a']);
  });

  it('creates the array for the first multi-file upload when data is empty', () => {
    expect(addUploadedFileToData(undefined, 'documents.0', 'urn:a')).toEqual({ documents: ['urn:a'] });
  });

  it('leaves data unchanged for a single-file upload', () => {
    const data = { document: 'urn:old' };

    expect(addUploadedFileToData(data, 'document', 'urn:new')).toBe(data);
  });

  it('leaves data unchanged when the upload returned no urn', () => {
    const data = { documents: [] };

    expect(addUploadedFileToData(data, 'documents.0', undefined)).toBe(data);
  });
});

describe('uploadPreviewFile', () => {
  const file = new File(['x'], 'a.txt');

  it('uploads under the root property id and records the urn at the indexed path', async () => {
    const upload = jest.fn().mockResolvedValue({ uploadedFile: { urn: 'urn:b' } });
    const updateData = jest.fn();

    await uploadPreviewFile(upload, updateData, file, 'type-1', 'documents.1');

    expect(upload).toHaveBeenCalledWith({ file, type: 'type-1', propertyId: 'documents' });
    const update = updateData.mock.calls[0][0];
    expect(update({ documents: ['urn:a'] })).toEqual({ documents: ['urn:a', 'urn:b'] });
  });

  it('does not touch the data when the upload fails', async () => {
    const upload = jest.fn().mockRejectedValue(new Error('400'));
    const updateData = jest.fn();

    await expect(uploadPreviewFile(upload, updateData, file, 'type-1', 'documents.0')).resolves.toBeUndefined();
    expect(updateData).not.toHaveBeenCalled();
  });
});

describe('FORM_SUPPORTING_DOCS_FILE_TYPE', () => {
  it('is the file type the form app uploads attachments with', () => {
    expect(FORM_SUPPORTING_DOCS_FILE_TYPE).toBe('form-supporting-documents');
  });
});

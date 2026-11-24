import { AdspId } from '@abgov/adsp-service-sdk';
import { defaultQueueSettings } from './settings';
import { checkRequestSize, type AttachmentReader, type AttachmentSize } from './sizeCheck';

const tenantId = AdspId.parse('urn:ads:platform:tenant-service:v2:/tenants/test');
const settings = { ...defaultQueueSettings(), autoQueueTokens: 25_000, autoQueuePages: 4, autoQueueCharacters: 8000 };
const fileUrn = 'urn:ads:platform:file-service:v1:/files/abc';

const readerOf =
  (attachment: AttachmentSize | null): AttachmentReader =>
  async () =>
    attachment;

const check = (agentId: string, attachment: AttachmentSize | null, context: Record<string, unknown>, text = 'Build it') =>
  checkRequestSize(
    {
      agentId,
      tenantId,
      content: [{ type: 'text', text }, ...(attachment ? [{ type: 'file', data: fileUrn }] : [])],
      context,
      turnEstimate: 6000,
    },
    settings,
    readerOf(attachment),
  );

describe('checkRequestSize', () => {
  it('queues a form build from a large document', async () => {
    const result = await check(
      'formGenerationAgent',
      { filename: 'Income-Support.docx', characters: 40_000, pages: 14, images: 0 },
      { formDefinitionId: 'income-support' },
    );

    expect(result).toMatchObject({
      size: 'big',
      queueable: true,
      target: { type: 'form', id: 'income-support' },
      reason: expect.stringContaining('14 pages'),
    });
    expect(result.estimateTokens).toBeGreaterThan(200_000);
  });

  it('runs a form build from a short document live', async () => {
    const result = await check(
      'formGenerationAgent',
      { filename: 'Feedback.docx', characters: 3000, pages: 2, images: 0 },
      { formDefinitionId: 'feedback' },
    );

    expect(result.size).toBe('small');
  });

  it('queues any other request whose estimate is over the threshold', async () => {
    const result = await check(
      'pdfGenerationAgent',
      { filename: 'Design.pdf', characters: 90_000, pages: 6, images: 6 },
      { pdfDefinitionId: 'invoice' },
    );

    expect(result).toMatchObject({ size: 'big', queueable: true, target: { type: 'pdf-template', id: 'invoice' } });
  });

  it('runs a small request live', async () => {
    const result = await check('pdfGenerationAgent', null, { pdfDefinitionId: 'invoice' }, 'Make the title bold');

    expect(result).toMatchObject({ size: 'small', estimateTokens: expect.any(Number) });
  });

  it('cannot queue a request that does not say what it works on, or for an agent that does not queue', async () => {
    const big = { filename: 'Design.pdf', characters: 200_000, images: 0 };

    expect((await check('pdfGenerationAgent', big, {})).queueable).toBe(false);
    expect((await check('AccessServiceAgent', big, { pdfDefinitionId: 'invoice' })).queueable).toBe(false);
  });

  it('names an email template by its notification type and event', async () => {
    const result = await check('notificationEmailTemplateAgent', null, {
      notificationTypeId: 'status',
      notificationType: 'form-service:form-submitted',
    });

    expect(result.target).toEqual({
      type: 'notification-template',
      id: 'status:form-service:form-submitted',
      name: 'form-service:form-submitted',
    });
  });
});

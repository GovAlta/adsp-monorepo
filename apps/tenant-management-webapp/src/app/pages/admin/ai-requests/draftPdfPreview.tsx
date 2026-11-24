import { GoabCallout } from '@abgov/react-components';
import * as handlebars from 'handlebars';
import { FunctionComponent, useMemo } from 'react';
import styled from 'styled-components';
import { getTemplateBody } from '@core-services/notification-shared';
import { formatDate } from '@lib/handlebarHelper';
import { PreviewPortal } from '../services/pdf/templates/previewPortal';

// pdf-service has helpers and partials this app doesn't, such as the form submission `elements` partial. The preview
// leaves out what they would show rather than fail.
const previewHandlebars = handlebars.create();
previewHandlebars.registerHelper('helperMissing', () => '');
previewHandlebars.registerHelper('formatDate', formatDate);
previewHandlebars.registerPartial('elements', '');

export interface PdfDraftPreview {
  header?: string;
  body: string;
  footer?: string;
  /** The sample data isn't valid JSON, so the preview fills the template without it. */
  sampleDataInvalid: boolean;
}

function sampleDataOf(variables?: string): { data: unknown; invalid: boolean } {
  if (!variables?.trim()) {
    return { data: {}, invalid: false };
  }
  try {
    return { data: JSON.parse(variables), invalid: false };
  } catch {
    return { data: {}, invalid: true };
  }
}

/** The template's styles in exactly one style element, as pdf-service adds them to each part. */
function stylesOf(additionalStyles?: string): string {
  const styles = additionalStyles?.trim();
  if (!styles) {
    return '';
  }
  const unwrapped = styles.match(/^<style[^>]*>([\s\S]*)<\/style>$/i)?.[1] ?? styles;
  return `<style>${unwrapped}</style>`;
}

/**
 * Fills a PDF template's header, body and footer with its sample data the way pdf-service does, as HTML to look at.
 * Throws when a part isn't a valid template.
 */
export function renderPdfDraft({
  template = '',
  header,
  footer,
  additionalStyles,
  variables,
}: Record<string, string | undefined>): PdfDraftPreview {
  const { data, invalid } = sampleDataOf(variables);
  const styles = stylesOf(additionalStyles);
  const render = (content: string, channel: string) =>
    previewHandlebars.compile(getTemplateBody(styles + content, channel, {}))({ data });

  return {
    header: header?.trim() ? render(header, 'pdf-header') : undefined,
    body: render(template, 'pdf'),
    footer: footer?.trim() ? render(footer, 'pdf-footer') : undefined,
    sampleDataInvalid: invalid,
  };
}

function previewOf(fields: Record<string, string>): PdfDraftPreview | { error: string } {
  try {
    return renderPdfDraft(fields);
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

interface DraftPdfPreviewProps {
  fields: Record<string, string>;
}

/** What a request's PDF template draft looks like filled with its sample data, before it's applied. */
export const DraftPdfPreview: FunctionComponent<DraftPdfPreviewProps> = ({ fields }: DraftPdfPreviewProps) => {
  const preview = useMemo(() => previewOf(fields), [fields]);

  if ('error' in preview) {
    return (
      <GoabCallout type="important" heading="Couldn't show a preview" testId="ai-request-preview-error">
        The draft has a template error: {preview.error}
      </GoabCallout>
    );
  }

  return (
    <>
      <p data-testid="ai-request-preview-note">
        The draft filled with the template's sample data. The PDF can differ a little: page breaks, and parts that need
        the PDF service, only show once it's generated.
      </p>
      {preview.sampleDataInvalid && (
        <GoabCallout type="information" testId="ai-request-preview-sample-data">
          The sample data isn't valid JSON, so the preview leaves it out.
        </GoabCallout>
      )}
      <Pages>
        {preview.header && (
          <>
            <div className="label">Header, at the top of every page</div>
            <PreviewPortal className="part" title="Header preview" html={preview.header} />
          </>
        )}
        <PreviewPortal className="body" title="PDF preview" html={preview.body} />
        {preview.footer && (
          <>
            <div className="label">Footer, at the bottom of every page</div>
            <PreviewPortal className="part" title="Footer preview" html={preview.footer} />
          </>
        )}
      </Pages>
    </>
  );
};

const Pages = styled.div`
  border: 1px solid var(--goa-color-greyscale-200);
  border-radius: var(--goa-border-radius-m);
  overflow: hidden;
  margin-bottom: var(--goa-space-l);

  .label {
    padding: var(--goa-space-xs) var(--goa-space-m);
    background: var(--goa-color-greyscale-100);
    color: var(--goa-color-text-secondary);
  }

  iframe {
    display: block;
    width: 100%;
    border: none;
    background: #fff;
  }

  .part {
    height: 120px;
  }

  .body {
    height: 640px;
  }
`;

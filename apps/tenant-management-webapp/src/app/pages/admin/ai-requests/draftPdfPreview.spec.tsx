import React from 'react';
import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import { DraftPdfPreview, renderPdfDraft } from './draftPdfPreview';

// The real page wrappers are .hbs files, which Jest loads as file names; this keeps each part's content visible.
jest.mock('@core-services/notification-shared', () => ({
  getTemplateBody: (body: string, channel: string) => `<div data-part="${channel}">${body}</div>`,
}));

const invoice = {
  header: '<h2>Invoice {{data.invoiceNumber}}</h2>',
  template: '<p>Bill to {{data.customer.name}}</p>',
  footer: '<span>Page footer</span>',
  additionalStyles: '<style>h2 { color: navy; }</style>',
  variables: '{"invoiceNumber": "INV-42", "customer": {"name": "Pat"}}',
};

describe('renderPdfDraft', () => {
  it('fills each part with the sample data, with the styles added once to each', () => {
    // Act
    const preview = renderPdfDraft(invoice);

    // Assert
    expect(preview).toEqual({
      header: '<div data-part="pdf-header"><style>h2 { color: navy; }</style><h2>Invoice INV-42</h2></div>',
      body: '<div data-part="pdf"><style>h2 { color: navy; }</style><p>Bill to Pat</p></div>',
      footer: '<div data-part="pdf-footer"><style>h2 { color: navy; }</style><span>Page footer</span></div>',
      sampleDataInvalid: false,
    });
  });

  it("leaves out what pdf-service helpers and partials this app doesn't have would show", () => {
    // Act
    const { body } = renderPdfDraft({ template: '<img src="{{fileId data.logo}}">{{> elements}}<p>Kept</p>' });

    // Assert
    expect(body).toBe('<div data-part="pdf"><img src=""><p>Kept</p></div>');
  });

  it('fills the template without sample data that is not valid JSON', () => {
    // Act
    const preview = renderPdfDraft({ template: '<p>{{data.name}}</p>', variables: '{ not json' });

    // Assert
    expect(preview).toMatchObject({ body: '<div data-part="pdf"><p></p></div>', sampleDataInvalid: true });
  });

  it('has no header or footer when the template has none', () => {
    // Act
    const preview = renderPdfDraft({ template: '<p>Body</p>', header: ' ', footer: undefined });

    // Assert
    expect(preview).toMatchObject({ header: undefined, footer: undefined });
  });
});

describe('DraftPdfPreview', () => {
  it('shows the header, body and footer in sandboxed frames', () => {
    // Act
    render(<DraftPdfPreview fields={invoice} />);

    // Assert
    for (const title of ['Header preview', 'PDF preview', 'Footer preview']) {
      expect(screen.getByTitle(title)).toHaveAttribute('sandbox', '');
    }
    expect(screen.getByTitle('PDF preview').getAttribute('srcdoc')).toContain('Bill to Pat');
  });

  it('explains a draft that is not a valid template', () => {
    // Act
    const { container } = render(<DraftPdfPreview fields={{ template: '{{#if data.ready}}<p>Open block' }} />);

    // Assert
    expect(container.querySelector('goa-callout[testid="ai-request-preview-error"]')).toHaveTextContent(
      'The draft has a template error',
    );
  });

  it('says when the sample data was left out', () => {
    // Act
    const { container } = render(<DraftPdfPreview fields={{ template: '<p>Body</p>', variables: '{ not json' }} />);

    // Assert
    expect(container.querySelector('goa-callout[testid="ai-request-preview-sample-data"]')).toBeInTheDocument();
  });
});

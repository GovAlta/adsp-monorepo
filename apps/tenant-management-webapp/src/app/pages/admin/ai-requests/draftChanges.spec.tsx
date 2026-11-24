import React from 'react';
import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import { DraftChanges, describeChanges, isTemplateTarget, orderedChangedFields } from './draftChanges';

const invoiceDraft = {
  base: {
    header: '<h2>Invoice</h2>',
    template: '<table class="items"></table>',
    additionalStyles: '',
  },
  current: {
    header: '<div class="hdr">\n  <h2>Invoice {{invoiceNumber}}</h2>\n</div>',
    template: '<table class="items"></table>\n<table class="totals"></table>',
    additionalStyles: '.hdr { display: flex; }',
  },
  changedFields: ['additionalStyles', 'header', 'template'],
};

describe('describeChanges', () => {
  it('lists the parts changed in template order, then those left alone', () => {
    // Act
    const description = describeChanges('pdf-template', invoiceDraft.changedFields);

    // Assert
    expect(description).toBe('header, template body and styles. Footer and sample data unchanged.');
  });

  it('says nothing about unchanged parts when every part changed', () => {
    // Act
    const description = describeChanges('notification-template', ['subject', 'title', 'subtitle', 'body']);

    // Assert
    expect(description).toBe('subject, title, subtitle and body.');
  });
});

describe('orderedChangedFields', () => {
  it('keeps fields this app does not know about yet, after the known ones', () => {
    // Act
    const fields = orderedChangedFields('notification-template', ['footerNote', 'body']);

    // Assert
    expect(fields).toEqual(['body', 'footerNote']);
  });
});

describe('isTemplateTarget', () => {
  it.each([
    ['pdf-template', true],
    ['notification-template', true],
    ['form', false],
  ])('is %s a template: %s', (type, expected) => {
    // Act
    const template = isTemplateTarget(type as never);

    // Assert
    expect(template).toBe(expected);
  });
});

describe('DraftChanges', () => {
  it('counts the parts changed', () => {
    // Act
    render(<DraftChanges type="pdf-template" draft={invoiceDraft} />);

    // Assert
    expect(screen.getByTestId('ai-request-changes-summary')).toHaveTextContent('3 parts changed:');
  });

  it('shows the lines removed and added in each part', () => {
    // Act
    render(<DraftChanges type="pdf-template" draft={invoiceDraft} />);

    // Assert
    const header = screen.getByTestId('ai-request-diff-header');
    expect(
      Array.from(header.querySelectorAll('[data-kind]')).map((row) => [row.getAttribute('data-kind'), row.textContent]),
    ).toEqual([
      ['removed', '- <h2>Invoice</h2>'],
      ['added', '+ <div class="hdr">'],
      ['added', '+   <h2>Invoice {{invoiceNumber}}</h2>'],
      ['added', '+ </div>'],
    ]);
  });

  it('says so when the draft changes nothing', () => {
    // Act
    render(<DraftChanges type="pdf-template" draft={{ base: {}, current: {}, changedFields: [] }} />);

    // Assert
    expect(screen.getByTestId('ai-request-no-changes')).toBeInTheDocument();
  });
});

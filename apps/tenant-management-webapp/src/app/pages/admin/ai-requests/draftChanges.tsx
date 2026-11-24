import { FunctionComponent, useMemo } from 'react';
import styled from 'styled-components';
import { AgentJobDetail, JobTargetType } from '@store/agentJobs/model';
import { collapseUnchanged, diffLines, DiffRow } from './lineDiff';

type TemplateTargetType = Exclude<JobTargetType, 'form'>;

/** The parts of each kind of template a request can change, in the order they appear in the template. */
const TEMPLATE_FIELDS: Record<TemplateTargetType, string[]> = {
  'pdf-template': ['header', 'template', 'footer', 'additionalStyles', 'variables'],
  'notification-template': ['subject', 'title', 'subtitle', 'body'],
};

const FIELD_LABELS: Record<string, string> = {
  header: 'Header',
  template: 'Template body',
  footer: 'Footer',
  additionalStyles: 'Styles',
  variables: 'Sample data',
  subject: 'Subject',
  title: 'Title',
  subtitle: 'Subtitle',
  body: 'Body',
};

const DIFF_PREFIXES = { same: '  ', added: '+ ', removed: '- ' };

function labelOf(field: string): string {
  return FIELD_LABELS[field] ?? field;
}

function listOf(items: string[]): string {
  return items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}` : items.join('');
}

function capitalized(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Changed fields in template order, followed by any field this app doesn't know about yet. */
export function orderedChangedFields(type: TemplateTargetType, changedFields: string[]): string[] {
  const known = TEMPLATE_FIELDS[type];
  return [
    ...known.filter((field) => changedFields.includes(field)),
    ...changedFields.filter((field) => !known.includes(field)),
  ];
}

/** Which parts a draft changes and which it leaves alone: "header and styles. Footer unchanged." */
export function describeChanges(type: TemplateTargetType, changedFields: string[]): string {
  const changed = orderedChangedFields(type, changedFields).map((field) => labelOf(field).toLowerCase());
  const unchanged = TEMPLATE_FIELDS[type]
    .filter((field) => !changedFields.includes(field))
    .map((field) => labelOf(field).toLowerCase());
  return `${listOf(changed)}.${unchanged.length ? ` ${capitalized(listOf(unchanged))} unchanged.` : ''}`;
}

export function isTemplateTarget(type: JobTargetType): type is TemplateTargetType {
  return type in TEMPLATE_FIELDS;
}

interface DiffRowLineProps {
  row: DiffRow;
}

const DiffRowLine: FunctionComponent<DiffRowLineProps> = ({ row }: DiffRowLineProps) =>
  row.kind === 'skipped' ? (
    <div data-kind="skipped">
      … {row.count} unchanged {row.count === 1 ? 'line' : 'lines'}
    </div>
  ) : (
    <div data-kind={row.kind}>
      {DIFF_PREFIXES[row.kind]}
      {row.text}
    </div>
  );

interface FieldDiffProps {
  field: string;
  before: string;
  after: string;
}

const FieldDiff: FunctionComponent<FieldDiffProps> = ({ field, before, after }: FieldDiffProps) => {
  const rows = useMemo(() => collapseUnchanged(diffLines(before, after)), [before, after]);
  return (
    <section data-testid={`ai-request-diff-${field}`}>
      <div className="field">{labelOf(field)}</div>
      <pre>
        {rows.map((row, index) => (
          <DiffRowLine key={index} row={row} />
        ))}
      </pre>
    </section>
  );
};

interface DraftChangesProps {
  type: TemplateTargetType;
  draft: NonNullable<AgentJobDetail['draft']>;
}

/** What a request's draft changes in the template, part by part, line by line. */
export const DraftChanges: FunctionComponent<DraftChangesProps> = ({ type, draft }: DraftChangesProps) => {
  const fields = orderedChangedFields(type, draft.changedFields);
  if (!fields.length) {
    return <p data-testid="ai-request-no-changes">The AI didn't change anything in the template.</p>;
  }
  return (
    <>
      <p data-testid="ai-request-changes-summary">
        <strong>
          {fields.length} {fields.length === 1 ? 'part' : 'parts'} changed:
        </strong>{' '}
        {describeChanges(type, draft.changedFields)}
      </p>
      <DiffBox>
        {fields.map((field) => (
          <FieldDiff key={field} field={field} before={draft.base[field] ?? ''} after={draft.current[field] ?? ''} />
        ))}
      </DiffBox>
    </>
  );
};

const DiffBox = styled.div`
  border: 1px solid var(--goa-color-greyscale-200);
  border-radius: var(--goa-border-radius-m);
  overflow: hidden;
  margin-bottom: var(--goa-space-l);

  .field {
    padding: var(--goa-space-xs) var(--goa-space-m);
    background: var(--goa-color-greyscale-100);
    color: var(--goa-color-text-secondary);
  }

  pre {
    margin: 0;
    overflow-x: auto;
    font-size: var(--goa-font-size-2);
  }

  pre > div {
    padding: 0 var(--goa-space-m);
    white-space: pre-wrap;
  }

  [data-kind='added'] {
    background: var(--goa-color-success-background, #e6f4ea);
  }

  [data-kind='removed'] {
    background: var(--goa-color-emergency-background, #fbe9e9);
  }

  [data-kind='skipped'] {
    color: var(--goa-color-text-secondary);
    font-style: italic;
  }
`;

import { GoabButton, GoabCallout, GoabFormItem, GoabInput } from '@abgov/react-components';
import { GoabInputOnChangeDetail } from '@abgov/ui-components-common';
import { FunctionComponent, useState } from 'react';
import { useDispatch } from 'react-redux';
import styled from 'styled-components';
import { updateQueueSettings } from '@store/agentJobs/actions';
import { QueueSettings } from '@store/agentJobs/model';
import { AppDispatch } from '@store/index';
import { SuccessNotification } from '@store/notifications/actions';

/** The settings form's fields, as typed. Shares are percentages here; agent-service keeps them as fractions. */
export interface SettingsDraft {
  quietStart: string;
  quietEnd: string;
  autoQueueTokens: string;
  autoQueuePages: string;
  autoQueueCharacters: string;
  dayShare: string;
  quietShare: string;
  maxWaitingPerUser: string;
  retentionDays: string;
}

type NumberField = Exclude<keyof SettingsDraft, 'quietStart' | 'quietEnd'>;

const NUMBER_FIELDS: NumberField[] = [
  'autoQueueTokens',
  'autoQueuePages',
  'autoQueueCharacters',
  'dayShare',
  'quietShare',
  'maxWaitingPerUser',
  'retentionDays',
];

const toPercent = (share: number) => String(Math.round(share * 100));

export function toSettingsDraft(settings: QueueSettings): SettingsDraft {
  return {
    quietStart: settings.quietHours.start,
    quietEnd: settings.quietHours.end,
    autoQueueTokens: String(settings.autoQueueTokens),
    autoQueuePages: String(settings.autoQueuePages),
    autoQueueCharacters: String(settings.autoQueueCharacters),
    dayShare: toPercent(settings.backgroundShare.day),
    quietShare: toPercent(settings.backgroundShare.quiet),
    maxWaitingPerUser: String(settings.maxWaitingPerUser),
    retentionDays: String(settings.retentionDays),
  };
}

/** Whether every number field holds a number; agent-service checks the ranges. */
export function hasNumbers(draft: SettingsDraft): boolean {
  return NUMBER_FIELDS.every((field) => draft[field].trim() !== '' && Number.isFinite(Number(draft[field])));
}

export function fromSettingsDraft(draft: SettingsDraft): Omit<QueueSettings, 'paused'> {
  return {
    quietHours: { start: draft.quietStart, end: draft.quietEnd },
    autoQueueTokens: Number(draft.autoQueueTokens),
    autoQueuePages: Number(draft.autoQueuePages),
    autoQueueCharacters: Number(draft.autoQueueCharacters),
    backgroundShare: { day: Number(draft.dayShare) / 100, quiet: Number(draft.quietShare) / 100 },
    maxWaitingPerUser: Number(draft.maxWaitingPerUser),
    retentionDays: Number(draft.retentionDays),
  };
}

interface FieldProps {
  name: keyof SettingsDraft;
  draft: SettingsDraft;
  label: string;
  type?: 'number' | 'time';
  width?: string;
  onChange: (name: keyof SettingsDraft, value: string) => void;
}

const DraftInput: FunctionComponent<FieldProps> = ({
  name,
  draft,
  label,
  type = 'number',
  width = '8ch',
  onChange,
}: FieldProps) => (
  <GoabInput
    name={name}
    type={type}
    value={draft[name]}
    width={width}
    ariaLabel={label}
    testId={`agent-queue-${name}`}
    onChange={({ value }: GoabInputOnChangeDetail) => onChange(name, value)}
  />
);

/** Quiet hours, what counts as a big request, and how the AI service key is shared, for the platform team. */
interface QueueSettingsFormProps {
  settings: QueueSettings;
}

export const QueueSettingsForm: FunctionComponent<QueueSettingsFormProps> = ({ settings }: QueueSettingsFormProps) => {
  const dispatch = useDispatch<AppDispatch>();
  const [draft, setDraft] = useState(() => toSettingsDraft(settings));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const change = (name: keyof SettingsDraft, value: string) => setDraft((current) => ({ ...current, [name]: value }));
  const field = (name: keyof SettingsDraft, label: string, width?: string) => (
    <DraftInput name={name} draft={draft} label={label} width={width} onChange={change} />
  );

  const save = async () => {
    if (!hasNumbers(draft)) {
      setError('Enter a number in every field.');
      return;
    }
    setSaving(true);
    try {
      const saved = await dispatch(updateQueueSettings(fromSettingsDraft(draft)));
      setDraft(toSettingsDraft(saved));
      setError(undefined);
      dispatch(SuccessNotification({ message: 'Queue settings saved.' }));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <SettingsBox data-testid="agent-queue-settings">
      <h3>Queue settings</h3>
      <GoabFormItem label="Quiet hours (Mountain time)">
        <div className="row">
          <DraftInput
            name="quietStart"
            type="time"
            width="14ch"
            draft={draft}
            label="Quiet hours start"
            onChange={change}
          />
          to
          <DraftInput
            name="quietEnd"
            type="time"
            width="14ch"
            draft={draft}
            label="Quiet hours end"
            onChange={change}
          />
        </div>
      </GoabFormItem>
      <GoabFormItem label="Queue a request automatically when" mt="m">
        <div className="row">it needs more than {field('autoQueueTokens', 'Tokens', '12ch')} tokens,</div>
        <div className="row">
          or a document has {field('autoQueuePages', 'Pages')} pages or{' '}
          {field('autoQueueCharacters', 'Characters', '10ch')} characters
        </div>
      </GoabFormItem>
      <GoabFormItem label="Background share of the key" mt="m">
        <div className="row">
          Daytime {field('dayShare', 'Daytime share in percent')} % · Quiet hours{' '}
          {field('quietShare', 'Quiet hours share in percent')} %
        </div>
      </GoabFormItem>
      <GoabFormItem label="Most requests one person can have waiting" mt="m">
        {field('maxWaitingPerUser', 'Most requests one person can have waiting')}
      </GoabFormItem>
      <GoabFormItem label="Keep results and chats for" mt="m">
        <div className="row">{field('retentionDays', 'Days to keep results and chats')} days</div>
      </GoabFormItem>
      {error && (
        <GoabCallout type="emergency" heading="Settings not saved" mt="m" testId="agent-queue-settings-error">
          {error}
        </GoabCallout>
      )}
      <GoabButton type="primary" mt="m" disabled={saving} testId="agent-queue-settings-save" onClick={save}>
        Save
      </GoabButton>
    </SettingsBox>
  );
};

const SettingsBox = styled.section`
  padding: var(--goa-space-m);
  border: 1px solid var(--goa-color-greyscale-200);
  border-radius: var(--goa-border-radius-m);
  background: var(--goa-color-greyscale-white);

  h3 {
    margin-top: 0;
  }

  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--goa-space-xs);
    margin-bottom: var(--goa-space-xs);
  }
`;

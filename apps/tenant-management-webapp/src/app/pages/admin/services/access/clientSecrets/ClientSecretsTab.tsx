import React, { FunctionComponent, ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import {
  GoabBadge,
  GoabButton,
  GoabButtonGroup,
  GoabCallout,
  GoabCircularProgress,
  GoabContainer,
  GoabDropdown,
  GoabDropdownItem,
  GoabFormItem,
  GoabIcon,
  GoabInput,
  GoabModal,
  GoabPagination,
  GoabRadioGroup,
  GoabRadioItem,
  GoabTemporaryNotificationCtrl,
  GoabTooltip,
} from '@abgov/react-components';
import { TemporaryNotification } from '@abgov/ui-components-common';
import type {
  GoabDropdownOnChangeDetail,
  GoabInputOnChangeDetail,
  GoabPaginationOnChangeDetail,
  GoabRadioGroupOnChangeDetail,
} from '@abgov/ui-components-common';
import styled from 'styled-components';
import { useDispatch, useSelector } from 'react-redux';
import type { AppDispatch, RootState } from '@store/index';
import { getAccessToken } from '@store/tenant/actions';
import {
  ClientSecretClient,
  ClientSecretsApi,
  RealmRotationMode,
  RotationSchedule,
  RotationSettings,
} from './clientSecretsApi';
import { createClientSecretsApi } from './clientSecretsHttpApi';
import { ContactsModal } from './ContactsModal';
import { DurationInput } from './DurationInput';
import {
  CLIENT_EXPIRY_NOTE,
  DISPLAY_TIME_ZONE,
  ROTATION_POLICY_NAME,
  ROTATION_PROFILE_NAME,
  VISIBLE_CONTACTS,
  optInWarning,
} from './constants';

const DAY_MS = 24 * 60 * 60 * 1000;
const DAY_SECONDS = 24 * 60 * 60;

/** Readable form of a duration in seconds, such as "90 days" or "2 minutes". */
export function formatSeconds(seconds: number): string {
  const units: [string, number][] = [
    ['day', DAY_SECONDS],
    ['hour', 3600],
    ['minute', 60],
  ];
  for (const [unit, size] of units) {
    if (seconds >= size && seconds % size === 0) {
      const count = seconds / size;
      return `${count} ${unit}${count === 1 ? '' : 's'}`;
    }
  }
  return `${seconds} second${seconds === 1 ? '' : 's'}`;
}

const PAGE_SIZES = [10, 25, 50, 100];

const MODE_HINT: Record<RealmRotationMode, string> = {
  off: 'Client secrets do not expire and no expiry notices are sent.',
  selected: 'Secret expiry is on for all clients by default. You can turn it off for individual clients below.',
};

// The same rules are enforced by the API; this gives immediate feedback.
export type ScheduleErrors = Partial<Record<keyof RotationSchedule, string>>;

export function validateScheduleFields(schedule: RotationSchedule): ScheduleErrors {
  const { expirationPeriod, rotatedExpirationPeriod, noticePeriod } = schedule;
  const errors: ScheduleErrors = {};
  const expirationValid = Number.isInteger(expirationPeriod) && expirationPeriod > 0;
  if (!expirationValid) {
    errors.expirationPeriod = 'Secret expiration must be a whole-number duration greater than zero.';
  }
  if (!(Number.isInteger(rotatedExpirationPeriod) && rotatedExpirationPeriod >= 0)) {
    errors.rotatedExpirationPeriod = 'Previous secret expiration must be a whole-number duration, 0 or more.';
  } else if (expirationValid && rotatedExpirationPeriod >= expirationPeriod) {
    errors.rotatedExpirationPeriod = 'Previous secret expiration must be smaller than Secret expiration.';
  }
  if (!(Number.isInteger(noticePeriod) && noticePeriod > 0)) {
    errors.noticePeriod = 'Notice period must be a whole-number duration greater than zero.';
  } else if (expirationValid && noticePeriod >= expirationPeriod) {
    errors.noticePeriod = 'The notice period must be shorter than the secret expiration.';
  }
  return errors;
}

export function validateSchedule(schedule: RotationSchedule): string | undefined {
  const errors = validateScheduleFields(schedule);
  return errors.expirationPeriod ?? errors.rotatedExpirationPeriod ?? errors.noticePeriod;
}

type Section = 'mode' | 'schedule' | 'clients';

interface ContactsEdit {
  client: ClientSecretClient;
}

interface SectionError {
  section: Section;
  message: string;
}

interface Confirmation {
  /** The section whose card shows the failure; the clients section by default. */
  section?: Section;
  heading: string;
  message: ReactNode;
  confirmLabel: string;
  destructive?: boolean;
  failure: string;
  success?: string;
  /** Skip reloading when the action changes nothing the page shows, such as sending a notification. */
  skipReload?: boolean;
  /** A client result replaces that client in the list instead of reloading everything. */
  run: () => Promise<ClientSecretClient | void>;
}

export function daysRemaining(expiresAt: string | undefined, now = Date.now()): number | undefined {
  return expiresAt ? Math.ceil((new Date(expiresAt).getTime() - now) / DAY_MS) : undefined;
}

const EXPIRING_SOON_DAYS = 14;

export function describeSchedule({
  expirationPeriod,
  rotatedExpirationPeriod,
  noticePeriod,
}: RotationSchedule): string {
  return (
    `Secrets expire after ${formatSeconds(expirationPeriod)}. Contacts are notified ${formatSeconds(noticePeriod)} before ` +
    `expiry. After you rotate a secret, the previous secret keeps working for ${formatSeconds(rotatedExpirationPeriod)}.`
  );
}

const LONG_DATE = new Intl.DateTimeFormat('en-US', {
  dateStyle: 'full',
  timeStyle: 'long',
  timeZone: DISPLAY_TIME_ZONE,
});

/** Like Keycloak's credentials tab: "Tuesday, February 23, 2027 at 1:41:01 PM CST". */
export function formatLongDate(value: string): string {
  return LONG_DATE.format(new Date(value));
}

/** "Name (clientId)" when the client has a name, otherwise just the clientId. */
export function clientLabel(client: Pick<ClientSecretClient, 'name' | 'clientId'>): string {
  return client.name ? `${client.name} (${client.clientId})` : client.clientId;
}

function describeExpiry(value?: string): string {
  if (!value) {
    return 'No expiry date is recorded.';
  }
  return `Secret ${new Date(value) > new Date() ? 'expires' : 'expired'} on ${formatLongDate(value)}`;
}

interface Props {
  api?: ClientSecretsApi;
  /** Keycloak admin console clients URL; defaults to the one built from the session when no api is given. */
  keycloakClientsUrl?: string;
}

const ConnectedClientSecretsTab: FunctionComponent = () => {
  const dispatch = useDispatch<AppDispatch>();
  const baseUrl = useSelector((state: RootState) => state.config.serviceUrls?.clientSecretRotationApiUrl);
  const keycloakClientsUrl = useSelector((state: RootState) => {
    const { realm } = state.session;
    return realm && state.config.keycloakApi?.url
      ? `${state.config.keycloakApi.url}/admin/${realm}/console/#/${realm}/clients`
      : undefined;
  });
  const api = useMemo(
    () =>
      createClientSecretsApi(
        () => baseUrl,
        () => dispatch(getAccessToken()),
      ),
    [baseUrl, dispatch],
  );
  return <ClientSecretsView api={api} keycloakClientsUrl={keycloakClientsUrl} />;
};

export const ClientSecretsTab: FunctionComponent<Props> = ({ api, keycloakClientsUrl }) =>
  api ? <ClientSecretsView api={api} keycloakClientsUrl={keycloakClientsUrl} /> : <ConnectedClientSecretsTab />;

// Where each client's Credentials tab in the Keycloak admin console is; omitted when the realm or console is unknown.
const ClientSecretsView: FunctionComponent<{ api: ClientSecretsApi; keycloakClientsUrl?: string }> = ({
  api,
  keycloakClientsUrl,
}) => {
  const [clients, setClients] = useState<ClientSecretClient[] | null>(null);
  const [settings, setSettings] = useState<RotationSettings | null>(null);
  const [draft, setDraft] = useState<Record<keyof RotationSchedule, string> | null>(null);
  const [draftMode, setDraftMode] = useState<RealmRotationMode | null>(null);
  const [error, setError] = useState<SectionError | null>(null);
  const [warning, setWarning] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(PAGE_SIZES[0]);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [contactsEdit, setContactsEdit] = useState<ContactsEdit | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      setClients(await api.list());
      setError(null);
    } catch (err) {
      setError({
        section: 'clients',
        message: `Failed to load clients.${err instanceof Error && err.message ? ` ${err.message}` : ''}`,
      });
    } finally {
      setLoading(false);
    }
  }, [api]);

  const loadSettings = useCallback(async () => {
    try {
      const loaded = await api.settings();
      setSettings(loaded);
      setDraftMode(loaded.mode);
      setDraft({
        expirationPeriod: String(loaded.expirationPeriod),
        rotatedExpirationPeriod: String(loaded.rotatedExpirationPeriod),
        noticePeriod: String(loaded.noticePeriod),
      });
      return loaded;
    } catch {
      setSettings(null);
      return undefined;
    }
  }, [api]);

  // The policy status comes first. Clients are only fetched when the policy is enabled.
  const reload = useCallback(async () => {
    const loaded = await loadSettings();
    if (!loaded || loaded.mode === 'off') {
      setClients(null);
      setLoading(false);
      setError(loaded ? null : { section: 'mode', message: 'Failed to load the rotation settings.' });
    } else {
      await refresh();
    }
  }, [loadSettings, refresh]);

  useEffect(() => {
    reload();
  }, [reload]);

  const act = async (
    action: () => Promise<ClientSecretClient | void>,
    failure: string,
    successMessage?: string,
    section: Section = 'clients',
    skipReload = false,
  ) => {
    setWorking(true);
    try {
      const updated = await action();
      // The save is done. Hide its overlay before any reload shows its own loader.
      setWorking(false);
      if (updated) {
        setClients((current) => current?.map((client) => (client.id === updated.id ? updated : client)) ?? current);
      } else if (!skipReload) {
        await reload();
      }
      if (successMessage) {
        TemporaryNotification.show(successMessage, { type: 'success', duration: 'long' });
      }
    } catch (err) {
      // The API explains why a change was refused, for example an invalid schedule.
      const reason = err instanceof Error && err.message ? ` ${err.message}` : '';
      setError({ section, message: `${failure}${reason}` });
    } finally {
      setWorking(false);
    }
  };

  const cancelConfirmation = () => setConfirmation(null);

  // Every change goes through a confirmation first.
  const confirmed = async () => {
    const pending = confirmation;
    setConfirmation(null);
    if (pending) {
      await act(pending.run, pending.failure, pending.success, pending.section, pending.skipReload);
    }
  };

  const mode = settings?.mode ?? 'off';
  const clientsHidden = !settings || mode === 'off';
  const graceDays = settings ? formatSeconds(settings.rotatedExpirationPeriod) : 'the grace period';

  const selectedMode = draftMode ?? mode;
  const modeChanged = selectedMode !== mode;

  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    return (clients ?? [])
      .filter((c) => !term || c.clientId.toLowerCase().includes(term) || c.name?.toLowerCase().includes(term))
      .sort(
        (a, b) =>
          (daysRemaining(a.expiresAt) ?? Number.MAX_SAFE_INTEGER) -
          (daysRemaining(b.expiresAt) ?? Number.MAX_SAFE_INTEGER),
      );
  }, [clients, search]);

  // Searching or changing the page size can leave the current page past the end.
  const lastPage = Math.max(1, Math.ceil(rows.length / perPage));
  const currentPage = Math.min(page, lastPage);
  const pageRows = rows.slice((currentPage - 1) * perPage, currentPage * perPage);

  const askMode = () => {
    const next = selectedMode;
    if (next === mode) {
      return;
    }
    setConfirmation({
      heading: `Turn secret expiry ${next === 'off' ? 'off' : 'on'}?`,
      message: <p>{MODE_HINT[next]}</p>,
      confirmLabel: next === 'off' ? 'Turn off' : 'Turn on',
      section: 'mode',
      failure: 'Failed to change the secret expiry setting.',
      success:
        next === 'off'
          ? 'Secret expiry was turned off. Client secrets no longer expire and their expiry dates were removed.'
          : 'Secret expiry was turned on. Enable the clients that should have expiring secrets in the table below.',
      run: async () => {
        setWarning('');
        setWarning(optInWarning(await api.setMode(next)));
      },
    });
  };

  const askOptIn = (client: ClientSecretClient, enable: boolean) =>
    setConfirmation({
      heading: `${enable ? 'Enable' : 'Disable'} secret expiry?`,
      message: (
        <p>
          {enable ? 'Enable' : 'Disable'} secret expiry for <strong>{clientLabel(client)}</strong>.
          {enable
            ? ' Its contacts are notified before the secret expires. Rotate the secret before then.'
            : ' Its secret will no longer expire and its expiry date will be removed.'}
        </p>
      ),
      confirmLabel: enable ? 'Enable' : 'Disable',
      destructive: !enable,
      failure: `Failed to update ${clientLabel(client)}.`,
      success: `Secret expiry was ${enable ? 'enabled' : 'disabled'} for ${clientLabel(client)}.`,
      run: () => api.setOptIn(client.id, enable),
    });

  const askRotate = (client: ClientSecretClient) =>
    setConfirmation({
      heading: 'Rotate client secret',
      message: (
        <p>
          Rotate the secret for <strong>{clientLabel(client)}</strong>? A new secret is generated, and the previous
          secret keeps working for {graceDays} so you can update your application. The client's contacts and the realm
          admins are notified by email.
        </p>
      ),
      confirmLabel: 'Rotate',
      failure: `Failed to rotate ${clientLabel(client)}.`,
      success: `The secret of ${clientLabel(client)} was rotated, and its contacts and the realm admins were notified. The previous secret keeps working for ${graceDays}.`,
      run: () => api.rotate(client.id),
    });

  const askInvalidate = (client: ClientSecretClient) =>
    setConfirmation({
      heading: 'Invalidate previous secret?',
      message: (
        <p>
          The previous secret for <strong>{clientLabel(client)}</strong> is removed immediately instead of at the end of
          the grace period. Applications still using it will stop working until they are updated with the current
          secret. The client's contacts and the realm admins are notified by email.
        </p>
      ),
      confirmLabel: 'Invalidate',
      destructive: true,
      failure: `Failed to invalidate the previous secret of ${clientLabel(client)}.`,
      success: `The previous secret of ${clientLabel(client)} was invalidated, and its contacts and the realm admins were notified.`,
      run: () => api.invalidateRotated(client.id),
    });

  const askNotify = (client: ClientSecretClient) =>
    setConfirmation({
      heading: 'Send expiry notification?',
      message: (
        <p>
          Email the contacts of <strong>{clientLabel(client)}</strong> ({client.contacts.join(', ')}) about the upcoming
          expiry.
        </p>
      ),
      confirmLabel: 'Send',
      failure: `Failed to notify ${clientLabel(client)}.`,
      success: `The expiry notification for ${clientLabel(client)} was sent to ${client.contacts.join(', ')}.`,
      run: () => api.notify(client.id),
      skipReload: true,
    });

  const saveContacts = async (contacts: string[]) => {
    if (!contactsEdit) {
      return;
    }
    const { client } = contactsEdit;
    setContactsEdit(null);
    await act(
      () => api.setContacts(client.id, contacts),
      `Failed to save the contacts of ${clientLabel(client)}.`,
      `The contacts of ${clientLabel(client)} were saved.`,
    );
  };

  const schedule: RotationSchedule | null = draft && {
    expirationPeriod: Number(draft.expirationPeriod),
    rotatedExpirationPeriod: Number(draft.rotatedExpirationPeriod),
    noticePeriod: Number(draft.noticePeriod),
  };
  const fieldErrors: ScheduleErrors = schedule && settings ? validateScheduleFields(schedule) : {};
  const scheduleError = schedule && settings ? validateSchedule(schedule) : undefined;
  const scheduleChanged =
    !!schedule &&
    !!settings &&
    (schedule.expirationPeriod !== settings.expirationPeriod ||
      schedule.rotatedExpirationPeriod !== settings.rotatedExpirationPeriod ||
      schedule.noticePeriod !== settings.noticePeriod);

  const askSaveSchedule = () => {
    if (!schedule || scheduleError) {
      return;
    }
    setConfirmation({
      heading: 'Save expiry schedule?',
      message: (
        <p>
          Secrets expire after {formatSeconds(schedule.expirationPeriod)}, contacts are notified{' '}
          {formatSeconds(schedule.noticePeriod)} before expiry, and the previous secret keeps working for{' '}
          {formatSeconds(schedule.rotatedExpirationPeriod)} after you rotate. This applies to every client that has
          secret expiry enabled.
        </p>
      ),
      confirmLabel: 'Save',
      section: 'schedule',
      failure: 'Failed to save the expiry schedule.',
      success: 'The expiry schedule was saved.',
      run: () => api.saveSchedule(schedule),
    });
  };

  const resetSchedule = () =>
    settings &&
    setDraft({
      expirationPeriod: String(settings.expirationPeriod),
      rotatedExpirationPeriod: String(settings.rotatedExpirationPeriod),
      noticePeriod: String(settings.noticePeriod),
    });

  // Laid out like the Keycloak executor form: the label on the left, the field with its help text on the right.
  const scheduleField = (key: keyof RotationSchedule, label: string, help: string) => (
    <FieldRow>
      <FieldLabel htmlFor={`schedule-${key}`}>{label}</FieldLabel>
      <div>
        <DurationInput
          name={key}
          value={draft?.[key] ?? ''}
          error={!!fieldErrors[key]}
          onChange={(value) => setDraft((current) => current && { ...current, [key]: value })}
          testId={`schedule-${key}`}
        />
        {fieldErrors[key] && (
          <FieldError data-testid={`schedule-${key}-error`} role="alert">
            <GoabIcon type="warning" theme="filled" size="small" />
            <span>{fieldErrors[key]}</span>
          </FieldError>
        )}
        <HelpText>{help}</HelpText>
      </div>
    </FieldRow>
  );

  return (
    <Layout>
      {working && (
        <div data-testid="client-secrets-working">
          <GoabCircularProgress visible={true} size="large" message="Saving..." variant="fullscreen" />
        </div>
      )}
      <GoabTemporaryNotificationCtrl testId="client-secrets-notifications" />

      <Description data-testid="client-secrets-description">
        <p>
          Client secrets can expire on a schedule. For clients that have secret expiry enabled, the contacts get a
          notice before the secret expires. Secrets are not rotated automatically: rotate the secret here or in Keycloak
          before it expires. After a rotation the previous secret keeps working for a grace period, so that you can
          update your application.
        </p>
      </Description>

      {mode === 'off' && settings && (
        <CalloutSpacing>
          <GoabCallout type="information" heading="Secret expiry is off" size="medium" testId="off-callout">
            Secrets do not expire and no expiry notices are sent. Turn secret expiry on to set an expiry schedule. The
            first time, this creates the <code>{ROTATION_POLICY_NAME}</code> client policy and its{' '}
            <code>{ROTATION_PROFILE_NAME}</code> profile in your realm.
          </GoabCallout>
        </CalloutSpacing>
      )}

      <GoabContainer type="non-interactive" accent="filled" padding="relaxed">
        <section aria-labelledby="rotation-mode-heading" data-testid="rotation-mode">
          <CardHeader>
            <h2 id="rotation-mode-heading">Secret expiry</h2>
            <GoabBadge
              type={mode === 'off' ? 'archived' : 'success'}
              content={mode === 'off' ? 'Expiry off' : 'Expiry on'}
              icon={false}
              testId="rotation-state"
            />
          </CardHeader>
          {error?.section === 'mode' && (
            <BannerSpacing>
              <GoabCallout type="emergency" heading="Something went wrong" size="medium" testId="mode-error">
                {error.message}
              </GoabCallout>
            </BannerSpacing>
          )}
          {warning && mode !== 'off' && (
            <BannerSpacing>
              <GoabCallout
                type="important"
                heading="Some clients were not enabled"
                size="medium"
                testId="opt-in-warning"
              >
                {warning}
              </GoabCallout>
            </BannerSpacing>
          )}
          <GoabRadioGroup
            name="rotation-switch"
            value={selectedMode === 'off' ? 'off' : 'on'}
            disabled={!settings}
            onChange={(detail: GoabRadioGroupOnChangeDetail) =>
              setDraftMode(detail.value === 'on' ? 'selected' : 'off')
            }
            testId="rotation-switch-group"
          >
            <GoabRadioItem name="rotation-switch" value="off" label="Off" description={MODE_HINT.off} />
            <GoabRadioItem
              name="rotation-switch"
              value="on"
              label="On"
              description="Secrets of all clients expire, and their contacts are notified before they do. You can turn expiry off for individual clients."
            />
          </GoabRadioGroup>
          <FormActions>
            <GoabButtonGroup alignment="start">
              <GoabButton type="primary" size="compact" disabled={!modeChanged} onClick={askMode} testId="mode-save">
                Save
              </GoabButton>
              <GoabButton
                type="tertiary"
                size="compact"
                disabled={!modeChanged}
                onClick={() => setDraftMode(mode)}
                testId="mode-cancel"
              >
                Cancel
              </GoabButton>
            </GoabButtonGroup>
            {modeChanged && <Unsaved data-testid="mode-unsaved">Unsaved changes</Unsaved>}
          </FormActions>
        </section>
      </GoabContainer>

      {settings && draft && mode !== 'off' && (
        <ContainerGap>
          <GoabContainer type="non-interactive" accent="filled" padding="relaxed">
            <section aria-labelledby="rotation-windows-heading" data-testid="rotation-windows">
              <CardHeader>
                <h2 id="rotation-windows-heading">Expiry schedule</h2>
              </CardHeader>
              {error?.section === 'schedule' && (
                <BannerSpacing>
                  <GoabCallout type="emergency" heading="Something went wrong" size="medium" testId="schedule-error">
                    {error.message}
                  </GoabCallout>
                </BannerSpacing>
              )}
              <ScheduleFields>
                {scheduleField(
                  'expirationPeriod',
                  'Secret expiration',
                  'How long a secret is valid before it expires. Rotate the secret before then.',
                )}
                {scheduleField(
                  'rotatedExpirationPeriod',
                  'Previous secret expiration',
                  'After you rotate a secret, this is how long the previous secret keeps working. It must be smaller than Secret expiration. At 0, the previous secret stops working as soon as you rotate.',
                )}
                {scheduleField(
                  'noticePeriod',
                  'Notice period',
                  'How long before the secret expires that the client contacts are notified.',
                )}
              </ScheduleFields>
              {!scheduleError && schedule && (
                <Summary data-testid="schedule-summary">{describeSchedule(schedule)}</Summary>
              )}
              <Note>
                Applies to every client that has secret expiry enabled. Notices are sent at least{' '}
                {settings.minNoticeGapDays} days apart, which is set by platform administrators.
              </Note>
              <FormActions>
                <GoabButtonGroup alignment="start">
                  <GoabButton
                    type="primary"
                    size="compact"
                    disabled={!scheduleChanged || !!scheduleError}
                    onClick={askSaveSchedule}
                    testId="schedule-save"
                  >
                    Save
                  </GoabButton>
                  <GoabButton
                    type="tertiary"
                    size="compact"
                    disabled={!scheduleChanged}
                    onClick={resetSchedule}
                    testId="schedule-cancel"
                  >
                    Cancel
                  </GoabButton>
                </GoabButtonGroup>
                {scheduleChanged && <Unsaved data-testid="schedule-unsaved">Unsaved changes</Unsaved>}
              </FormActions>
            </section>
          </GoabContainer>
        </ContainerGap>
      )}

      {!clientsHidden && (
        <SectionHeader>
          <h2>Clients</h2>
        </SectionHeader>
      )}

      {!clientsHidden && (
        <GoabCallout type="information" size="medium" testId="client-expiry-note">
          {CLIENT_EXPIRY_NOTE}
        </GoabCallout>
      )}

      {error?.section === 'clients' && (
        <GoabCallout type="emergency" heading="Something went wrong" size="medium" testId="client-secrets-error">
          {error.message}
        </GoabCallout>
      )}

      {!clientsHidden && (
        <SearchRow>
          <GoabInput
            name="client-search"
            type="search"
            size="compact"
            leadingIcon="search"
            placeholder="Search clients"
            ariaLabel="Search clients"
            value={search}
            width="28ch"
            onChange={(detail: GoabInputOnChangeDetail) => {
              setSearch(detail.value);
              setPage(1);
            }}
            testId="client-search"
          />
          {modeChanged && <Unsaved>Save the rotation setting above to apply it to these clients.</Unsaved>}
        </SearchRow>
      )}

      {loading && (
        <LoaderRow data-testid="clients-loading">
          <GoabCircularProgress visible={true} size="large" message="Loading clients..." variant="inline" />
        </LoaderRow>
      )}

      {!clientsHidden && !loading && (
        <>
          <ClientList>
            {pageRows.map((client) => {
              const days = daysRemaining(client.expiresAt);
              const open = expandedId === client.id;
              // Editable only while rotation is on. Off keeps showing the stored opt-in, locked.
              const enabled = client.optedIn;
              // The API only acts on clients the saved mode covers.
              const covered = mode === 'selected' && client.optedIn;
              const canNotify = covered && !!client.expiresAt && client.contacts.length > 0;
              const actionsHint = !covered
                ? 'Turn secret expiry on for this client to rotate its secret or send notifications.'
                : !client.expiresAt
                  ? 'No expiry date is recorded yet, so a notification cannot be sent.'
                  : client.contacts.length === 0
                    ? 'Add a contact to send a notification.'
                    : undefined;
              const previousValid =
                !!client.rotatedSecretExpiresAt && new Date(client.rotatedSecretExpiresAt) > new Date();
              return (
                <ClientCard key={client.id} $open={open} data-testid={`secret-row-${client.id}`}>
                  <ClientToggle
                    type="button"
                    aria-expanded={open}
                    aria-controls={`client-panel-${client.id}`}
                    onClick={() => setExpandedId(open ? null : client.id)}
                    data-testid={`secret-toggle-${client.id}`}
                  >
                    <GoabTooltip content={clientLabel(client)} position="top">
                      <ClientTitle>
                        <ClientName>{client.name || client.clientId}</ClientName>
                        {client.name && <ClientId>{client.clientId}</ClientId>}
                      </ClientTitle>
                    </GoabTooltip>
                    <ToggleBadges>
                      <span data-testid={`days-${client.id}`}>
                        {days !== undefined && (
                          <GoabBadge
                            type={days <= 0 ? 'emergency' : days <= EXPIRING_SOON_DAYS ? 'important' : 'information'}
                            content={days <= 0 ? 'Expired' : `${days} day${days === 1 ? '' : 's'} left`}
                            icon={false}
                          />
                        )}
                      </span>
                      <GoabBadge
                        type={enabled ? 'success' : 'important'}
                        content={enabled ? 'Expiry on' : 'Expiry off'}
                        icon={true}
                      />
                      <GoabIcon type={open ? 'chevron-down' : 'chevron-forward'} />
                    </ToggleBadges>
                  </ClientToggle>
                  {open && (
                    <ClientPanel id={`client-panel-${client.id}`}>
                      <Facts>
                        <Fact>
                          <FactLabel>Client secret</FactLabel>
                          <span>{describeExpiry(client.expiresAt)}</span>
                        </Fact>
                        {client.rotatedSecretExpiresAt && (
                          <Fact>
                            <FactLabel>Previous secret</FactLabel>
                            <span>{describeExpiry(client.rotatedSecretExpiresAt)}</span>
                          </Fact>
                        )}
                      </Facts>
                      <Facts>
                        <Fact>
                          <FactLabel>Last rotated</FactLabel>
                          <span>{client.lastRotatedAt ? formatLongDate(client.lastRotatedAt) : '-'}</span>
                        </Fact>
                        <Fact>
                          <FactLabel>Contact</FactLabel>
                          <span data-testid={`contacts-${client.id}`}>
                            {client.contacts.length === 0 ? (
                              <Unsaved>None</Unsaved>
                            ) : (
                              <>
                                {client.contacts.slice(0, VISIBLE_CONTACTS).join(', ')}
                                {client.contacts.length > VISIBLE_CONTACTS &&
                                  ` +${client.contacts.length - VISIBLE_CONTACTS} more`}
                              </>
                            )}
                          </span>
                          <ActionButton
                            type="button"
                            onClick={() => setContactsEdit({ client })}
                            data-testid={`edit-contacts-${client.id}`}
                          >
                            {client.contacts.length > 0 ? 'Edit contacts' : 'Add contacts'}
                          </ActionButton>
                        </Fact>
                        <Fact>
                          <FactLabel>Secret expiry</FactLabel>
                          <GoabTooltip
                            content={
                              mode !== 'selected'
                                ? 'Turn secret expiry on for the realm first'
                                : enabled
                                  ? 'Turn off: stop expiry and notices for this client'
                                  : 'Turn on: give this client a secret expiry and notices'
                            }
                            position="top"
                          >
                            <ToggleSwitch
                              type="button"
                              role="switch"
                              aria-checked={enabled}
                              aria-label={`Enable secret expiry for ${client.clientId}`}
                              disabled={mode !== 'selected'}
                              onClick={() => askOptIn(client, !enabled)}
                              data-testid={`opt-in-${client.id}`}
                            >
                              <span className="track">
                                <span className="thumb" />
                              </span>
                              <span>{enabled ? 'Expiry on' : 'Expiry off'}</span>
                            </ToggleSwitch>
                          </GoabTooltip>
                        </Fact>
                      </Facts>
                      {actionsHint && (
                        <ActionsHint data-testid={`actions-hint-${client.id}`}>{actionsHint}</ActionsHint>
                      )}
                      <PanelActions>
                        <GoabTooltip
                          content={covered ? 'Rotate secret now' : 'Requires secret expiry to be enabled'}
                          position="top"
                        >
                          <ActionButton
                            type="button"
                            disabled={!covered}
                            onClick={() => askRotate(client)}
                            data-testid={`rotate-${client.id}`}
                          >
                            Rotate secret
                          </ActionButton>
                        </GoabTooltip>
                        <GoabTooltip
                          content={
                            previousValid
                              ? 'Make the previous secret stop working now'
                              : 'No previous secret to invalidate'
                          }
                          position="top"
                        >
                          <ActionButton
                            type="button"
                            $danger
                            disabled={!covered || !previousValid}
                            onClick={() => askInvalidate(client)}
                            data-testid={`invalidate-${client.id}`}
                          >
                            Invalidate previous secret
                          </ActionButton>
                        </GoabTooltip>
                        <GoabTooltip
                          content={
                            canNotify
                              ? 'Send expiry notification to contacts'
                              : 'Requires secret expiry to be enabled, an expiry date and a contact'
                          }
                          position="top"
                        >
                          <ActionButton
                            type="button"
                            disabled={!canNotify}
                            onClick={() => askNotify(client)}
                            data-testid={`notify-${client.id}`}
                          >
                            Send notification
                          </ActionButton>
                        </GoabTooltip>
                        {keycloakClientsUrl && (
                          <KeycloakLink
                            href={`${keycloakClientsUrl}/${client.id}/credentials`}
                            target="_blank"
                            rel="noopener noreferrer"
                            data-testid={`keycloak-link-${client.id}`}
                          >
                            Open in Keycloak
                            <GoabIcon type="open" size="small" />
                          </KeycloakLink>
                        )}
                      </PanelActions>
                    </ClientPanel>
                  )}
                </ClientCard>
              );
            })}
          </ClientList>

          {rows.length > 0 && (
            <PageFooter>
              <PageSize>
                <span>Rows per page</span>
                <GoabDropdown
                  size="compact"
                  width="10ch"
                  name="client-page-size"
                  value={String(perPage)}
                  onChange={(detail: GoabDropdownOnChangeDetail) => {
                    setPerPage(Number(detail.value));
                    setPage(1);
                  }}
                  testId="client-page-size"
                >
                  {PAGE_SIZES.map((size) => (
                    <GoabDropdownItem key={size} value={String(size)} label={String(size)} />
                  ))}
                </GoabDropdown>
                <span data-testid="client-page-summary">
                  {(currentPage - 1) * perPage + 1}-{Math.min(currentPage * perPage, rows.length)} of {rows.length}
                </span>
              </PageSize>
              <GoabPagination
                itemCount={rows.length}
                perPageCount={perPage}
                pageNumber={currentPage}
                onChange={(detail: GoabPaginationOnChangeDetail) => setPage(detail.page)}
                testId="client-pagination"
              />
            </PageFooter>
          )}

          {clients && clients.length === 0 && <p>No confidential clients in this realm.</p>}
        </>
      )}

      {confirmation && (
        <GoabModal
          heading={confirmation.heading}
          open={true}
          onClose={cancelConfirmation}
          testId="confirm-modal"
          actions={
            <GoabButtonGroup alignment="end">
              <GoabButton type="secondary" size="compact" onClick={cancelConfirmation} testId="confirm-cancel">
                Cancel
              </GoabButton>
              <GoabButton
                type="primary"
                variant={confirmation.destructive ? 'destructive' : 'normal'}
                size="compact"
                onClick={confirmed}
                testId="confirm-ok"
              >
                {confirmation.confirmLabel}
              </GoabButton>
            </GoabButtonGroup>
          }
        >
          {confirmation.message}
        </GoabModal>
      )}
      {contactsEdit && (
        <ContactsModal
          heading={`Contacts for ${clientLabel(contactsEdit.client)}`}
          contacts={contactsEdit.client.contacts}
          searchUsers={api.searchUsers}
          onSave={saveContacts}
          onClose={() => setContactsEdit(null)}
        />
      )}
    </Layout>
  );
};

const Layout = styled.div`
  padding: var(--goa-space-l) 0;
  min-width: 0;
  max-width: 100%;

  td {
    vertical-align: middle;
  }
`;

const ClientList = styled.div`
  display: flex;
  flex-direction: column;
  gap: var(--goa-space-s);
`;

const ClientCard = styled.div<{ $open: boolean }>`
  border: 1px solid
    ${({ $open }) => ($open ? 'var(--goa-color-interactive-default)' : 'var(--goa-color-greyscale-200)')};
  border-radius: var(--goa-border-radius-m, 4px);
  background: var(--goa-color-greyscale-white, #fff);
`;

const ClientToggle = styled.button`
  display: flex;
  align-items: center;
  gap: var(--goa-space-m);
  width: 100%;
  padding: var(--goa-space-m);
  border: 0;
  background: transparent;
  font: inherit;
  text-align: left;
  cursor: pointer;
`;

const ClientTitle = styled.span`
  display: flex;
  align-items: baseline;
  gap: var(--goa-space-m);
  min-width: 0;
  max-width: min(36rem, 55vw);
`;

const ClientName = styled.span`
  font-weight: var(--goa-font-weight-bold, bold);
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`;

const ToggleBadges = styled.span`
  display: flex;
  align-items: center;
  flex-shrink: 0;
  gap: var(--goa-space-s);
  margin-left: auto;
`;

const ClientPanel = styled.div`
  padding: var(--goa-space-m) var(--goa-space-l) var(--goa-space-s);
  border-top: 1px solid var(--goa-color-greyscale-200);
  background: var(--goa-color-greyscale-50, #f8f8f8);
`;

const Facts = styled.div`
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr));
  gap: var(--goa-space-l);
  padding: var(--goa-space-m) 0;

  & + & {
    border-top: 1px solid var(--goa-color-greyscale-200);
  }
`;

const Fact = styled.div`
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--goa-space-xs);
  overflow-wrap: anywhere;
`;

const FactLabel = styled.span`
  font-size: var(--goa-font-size-1, 0.75rem);
  font-weight: var(--goa-font-weight-bold, bold);
  text-transform: uppercase;
  color: var(--goa-color-text-secondary);
`;

const ActionsHint = styled.p`
  margin: 0;
  padding-bottom: var(--goa-space-s);
  font-size: var(--goa-font-size-2);
  color: var(--goa-color-text-secondary);
`;

const PanelActions = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: var(--goa-space-xl);
  padding: var(--goa-space-m) 0;
  border-top: 1px solid var(--goa-color-greyscale-200);
`;

const ToggleSwitch = styled.button`
  display: inline-flex;
  align-items: center;
  gap: 0.75rem;
  padding: 0;
  border: 0;
  background: transparent;
  font: inherit;
  cursor: pointer;

  .track {
    position: relative;
    width: 2.5rem;
    height: 1.5rem;
    border-radius: 1rem;
    background: var(--goa-color-greyscale-400);
    transition: background 0.15s;
  }

  .thumb {
    position: absolute;
    top: 0.25rem;
    left: 0.25rem;
    width: 1rem;
    height: 1rem;
    border-radius: 50%;
    background: var(--goa-color-greyscale-white, #fff);
    transition: transform 0.15s;
  }

  &[aria-checked='true'] .track {
    background: var(--goa-color-interactive-default);
  }

  &[aria-checked='true'] .thumb {
    transform: translateX(1rem);
  }

  &:focus-visible .track {
    outline: 3px solid var(--goa-color-interactive-focus);
    outline-offset: 2px;
  }

  &:disabled {
    cursor: not-allowed;
    opacity: 0.5;
  }
`;

const ActionButton = styled.button<{ $danger?: boolean }>`
  padding: 0;
  border: 0;
  background: transparent;
  font: inherit;
  cursor: pointer;
  color: ${({ $danger }) => ($danger ? 'var(--goa-color-emergency-default)' : 'var(--goa-color-interactive-default)')};

  &:hover:not(:disabled) {
    text-decoration: underline;
  }

  &:disabled {
    color: var(--goa-color-greyscale-400);
    cursor: not-allowed;
  }
`;

const KeycloakLink = styled.a`
  display: inline-flex;
  align-items: center;
  gap: var(--goa-space-2xs, 0.25rem);
  margin-left: auto;
  color: var(--goa-color-interactive-default);
`;

const SectionHeader = styled.div`
  display: flex;
  align-items: center;
  gap: var(--goa-space-m);
  margin: var(--goa-space-xl, 2rem) 0 var(--goa-space-m, 1rem);

  h2 {
    margin: 0;
  }
`;

const ScheduleFields = styled.div`
  display: flex;
  flex-direction: column;
  gap: var(--goa-space-l);
`;

const FieldRow = styled.div`
  display: grid;
  grid-template-columns: minmax(10rem, 1fr) 4fr;
  gap: var(--goa-space-xl);
  align-items: start;
`;

const FieldLabel = styled.label`
  font-weight: var(--goa-font-weight-bold, bold);
  padding-top: var(--goa-space-s);
`;

const FieldError = styled.div`
  display: flex;
  align-items: center;
  gap: var(--goa-space-xs);
  margin-top: var(--goa-space-xs);
  font-size: var(--goa-font-size-2);
  color: var(--goa-color-emergency-default);
`;

const HelpText = styled.p`
  margin: var(--goa-space-xs) 0 0;
  font-size: var(--goa-font-size-2);
  color: var(--goa-color-text-secondary);
`;

const FormActions = styled.div`
  display: flex;
  align-items: center;
  gap: var(--goa-space-m);
  margin-top: var(--goa-space-m);
`;

const Unsaved = styled.span`
  color: var(--goa-color-text-secondary);
  font-style: italic;
`;

const Summary = styled.p`
  margin: var(--goa-space-l) 0 0;
`;

const CardHeader = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--goa-space-m);
  margin-bottom: var(--goa-space-l);

  h2 {
    margin: 0;
  }
`;

const CalloutSpacing = styled.div`
  margin: var(--goa-space-m) 0;
`;

const BannerSpacing = styled.div`
  margin-bottom: var(--goa-space-m);
`;

const ContainerGap = styled.div`
  margin-top: var(--goa-space-l);
`;

const SearchRow = styled.div`
  display: flex;
  align-items: center;
  gap: var(--goa-space-m);
  margin-bottom: var(--goa-space-m);
`;

const LoaderRow = styled.div`
  display: flex;
  justify-content: center;
  padding: var(--goa-space-xl) 0;
`;

const PageFooter = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: var(--goa-space-m);
  margin-top: var(--goa-space-m);
`;

const PageSize = styled.div`
  display: flex;
  align-items: center;
  gap: var(--goa-space-s);
`;

const Note = styled.p`
  margin: var(--goa-space-m, 1rem) 0 var(--goa-space-m, 1rem);
  padding-top: var(--goa-space-s, 0.75rem);
  color: var(--goa-color-text-secondary);
`;

const Description = styled.section`
  margin-bottom: 0;

  p {
    margin: 0 0 var(--goa-space-s);
  }
`;

const ClientId = styled.span`
  font-size: var(--goa-font-size-2);
  color: var(--goa-color-text-secondary);
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`;

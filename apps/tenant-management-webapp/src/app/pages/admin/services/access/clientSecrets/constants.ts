// Names of the Keycloak objects created in the realm when rotation is first turned on.
export const ROTATION_POLICY_NAME = 'secret-rotation';
export const ROTATION_PROFILE_NAME = 'secret-rotation-profile';

// The API enforces the same limits on a client's contact list.
export const CONTACT_EMAIL_PATTERN = /^[^\s@,]+@[^\s@,.]+(?:\.[^\s@,.]+)+$/;
export const MAX_CONTACTS_LENGTH = 255;
// Searching the realm's users starts after a short pause in typing.
export const MIN_USER_SEARCH_LENGTH = 3;
// Same zone the notification emails use, so dates match between the portal and the emails.
export const DISPLAY_TIME_ZONE = 'America/Edmonton';

export const CLIENT_EXPIRY_NOTE =
  'Secrets are not rotated on a schedule. Use Rotate secret on a client before its secret expires. Saving any change to a client, including its contacts, starts the expiry clock for a client that has secret expiry enabled but no expiry date yet.';
// Contacts listed on a client row before the rest collapse into a count.
export const VISIBLE_CONTACTS = 2;
export const USER_SEARCH_DELAY_MS = 300;

// Clients listed by id in the opt-in warning before the rest collapse into a count.
const VISIBLE_FAILED_CLIENTS = 5;

/** Warning shown when turning expiry on could not enable every client. Empty when everything was enabled. */
export const optInWarning = (result?: { failed: string[]; listFailed: boolean } | void): string => {
  if (!result) {
    return '';
  }
  if (result.listFailed) {
    return 'Secret expiry is on, but the clients could not be listed, so none were enabled. Enable them from the table below.';
  }
  if (result.failed.length === 0) {
    return '';
  }
  const shown = result.failed.slice(0, VISIBLE_FAILED_CLIENTS).join(', ');
  const more = result.failed.length - VISIBLE_FAILED_CLIENTS;
  return `Secret expiry is on, but ${result.failed.length} client(s) could not be enabled: ${shown}${
    more > 0 ? ` and ${more} more` : ''
  }. Enable them from the table below.`;
};

// Checks the ConfigMap access-service-alert-settings and writes it as a parameter file for render-manifests.sh.
// The repository and its workflow logs are public, so an error names a known key and never shows a value.
// Usage: node alert-settings.js <output-file> < configmap.json
const { readFileSync, writeFileSync } = require('node:fs');
const { isIP } = require('node:net');

const severity = (value) => (/^(info|warning)$/.test(value) ? value : reject('must be info or warning'));

const wholeNumber = (maximum) => (value) =>
  /^[1-9]\d{0,6}$/.test(value) && Number(value) <= maximum
    ? value
    : reject(`must be a whole number from 1 to ${maximum}`);

// The rules remove the events that match a list. An event can have no client ID, so the pattern of an empty list must
// not match an empty text.
const MATCHES_NOTHING = '[^\\s\\S]';
const list = (isValid, reason) => (value, hidden) => {
  const items = value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  if (!items.every(isValid)) reject(reason);
  if (items.length === 0) return MATCHES_NOTHING;
  const pattern = `(${items.map((item) => item.replaceAll('.', '[.]')).join('|')})`;
  hidden.push(...items, pattern);
  return pattern;
};

const addresses = list((item) => isIP(item) !== 0, 'can contain only single addresses, not ranges or host names');
const clientIds = list(
  (item) => /^[A-Za-z0-9._:/-]+$/.test(item),
  'contains a client ID with a character that is not a letter, a digit or one of . _ : / -',
);

const SETTINGS = {
  MANY_CLIENTS_SEVERITY: severity,
  LOGIN_AFTER_FAILURES_SEVERITY: severity,
  UNAPPROVED_CREATOR_SEVERITY: severity,
  NEW_ACCOUNT_SECOND_IP_SEVERITY: severity,
  MANY_FAILURES_SEVERITY: severity,
  SCRIPTED_SIGNUP_SEVERITY: severity,
  SIGN_IN_FROM_POD_SEVERITY: severity,
  MANY_CLIENTS_MIN_CLIENTS: wholeNumber(1000000),
  MANY_CLIENTS_MIN_FAILED: wholeNumber(1000000),
  LOGIN_AFTER_FAILURES_MIN_FAILURES: wholeNumber(1000000),
  // The rule reads 24 hours of logs.
  NEW_ACCOUNT_MAX_AGE_HOURS: wholeNumber(24),
  MANY_FAILURES_PER_IP: wholeNumber(1000000),
  MANY_FAILURES_TOTAL: wholeNumber(1000000),
  SCRIPTED_SIGNUP_MIN_PER_IP: wholeNumber(1000000),
  EXCLUDED_IPS: addresses,
  APPROVED_CREATORS: clientIds,
  NOISY_REFRESH_CLIENTS: clientIds,
};

function reject(reason) {
  throw new Error(reason);
}

function toParameters(data) {
  const settings = data ?? {};
  const parameters = {};
  const hidden = [];
  // The name of an unknown key can be a private value, for example when a list is on two lines of the values file.
  const unknown = Object.keys(settings).filter((key) => !Object.hasOwn(SETTINGS, key)).length;
  const errors = unknown > 0 ? [`It has ${unknown} keys that are not known settings`] : [];
  for (const [key, convert] of Object.entries(SETTINGS)) {
    if (typeof settings[key] !== 'string') {
      errors.push(`${key} is missing`);
      continue;
    }
    try {
      parameters[key] = convert(settings[key].trim(), hidden);
    } catch (error) {
      errors.push(`${key} ${error.message}`);
    }
  }
  if (errors.length > 0) {
    throw new Error(`The ConfigMap access-service-alert-settings is not correct:\n${errors.join('\n')}`);
  }
  return { parameters, hidden };
}

function main([output]) {
  if (!output) {
    console.error('Usage: node alert-settings.js <output-file> < configmap.json');
    process.exit(2);
  }
  let configMap;
  try {
    configMap = JSON.parse(readFileSync(0, 'utf8'));
  } catch {
    // The text of a JSON error contains a part of the input.
    console.error('The input is not the JSON of a ConfigMap');
    process.exit(1);
  }
  try {
    const { parameters, hidden } = toParameters(configMap?.data);
    if (process.env.GITHUB_ACTIONS === 'true') {
      for (const value of hidden) console.log(`::add-mask::${value}`);
    }
    writeFileSync(
      output,
      Object.entries(parameters)
        .map(([key, value]) => `${key}=${value}\n`)
        .join(''),
    );
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}

module.exports = { toParameters };

if (require.main === module) main(process.argv.slice(2));

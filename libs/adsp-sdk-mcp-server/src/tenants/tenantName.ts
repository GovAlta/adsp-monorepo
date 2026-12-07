const MAX_LENGTH = 50;
// Stricter than tenant-service, which also takes digits and underscores: the agent proposes names, so it gets the narrow
// form the ADSP runbook asks people for.
const LETTERS_AND_SINGLE_SPACES = /^[A-Za-z]+( [A-Za-z]+)*$/;
const ENVIRONMENT_WORDS = new Set(['dev', 'uat', 'test', 'prod']);

export type TenantNameCheck = { ok: true; name: string } | { ok: false; reason: string };

export function checkTenantName(input: unknown): TenantNameCheck {
  const name = typeof input === 'string' ? input.trim() : '';
  if (!name) {
    return { ok: false, reason: 'Give the tenant a name.' };
  }
  if (name.length > MAX_LENGTH) {
    return { ok: false, reason: `The name can be at most ${MAX_LENGTH} characters long.` };
  }
  if (!LETTERS_AND_SINGLE_SPACES.test(name)) {
    return { ok: false, reason: 'Use letters and single spaces only.' };
  }
  if (name.split(' ').some((word) => ENVIRONMENT_WORDS.has(word.toLowerCase()))) {
    return {
      ok: false,
      reason: "Don't use Dev, UAT, Test or Prod as a word in the name; the environment is already part of the tenant.",
    };
  }
  return { ok: true, name };
}

/** tenant-service treats names that differ only in case as the same name. */
export function tenantNameKey(name: string): string {
  return name.toLowerCase();
}

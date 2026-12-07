import { createMemorySignInStore } from '../signIn/store';
import { createCreationConfirmations, CreationConfirmationsOptions } from './creationConfirmations';

const ENVIRONMENT = 'UAT';

function create(options: Partial<CreationConfirmationsOptions> = {}) {
  return createCreationConfirmations({ store: createMemorySignInStore(), environment: ENVIRONMENT, ...options });
}

describe('createCreationConfirmations', () => {
  it('opens a confirmation for the caller, name and environment, with its own elicitation', async () => {
    const confirmations = create();

    const { state, elicitationId } = await confirmations.open('user-1', 'Child Care');

    expect(state).toMatch(/^[A-Za-z0-9_-]{43}$/);
    await expect(confirmations.find(state)).resolves.toEqual({
      callerSub: 'user-1',
      name: 'Child Care',
      environment: ENVIRONMENT,
      elicitationId,
    });
  });

  it('reuses the open confirmation when the caller asks again for the same name, in any case', async () => {
    const confirmations = create();

    const first = await confirmations.open('user-1', 'Child Care');
    const second = await confirmations.open('user-1', 'child care');

    expect(second).toEqual(first);
  });

  it('keeps confirmations for different callers or names apart', async () => {
    const confirmations = create();

    const first = await confirmations.open('user-1', 'Child Care');

    expect((await confirmations.open('user-2', 'Child Care')).state).not.toBe(first.state);
    expect((await confirmations.open('user-1', 'Elder Care')).state).not.toBe(first.state);
  });

  it('confirms once per form token, and the confirmation is gone after', async () => {
    const confirmations = create();
    const { state } = await confirmations.open('user-1', 'Child Care');
    const formToken = await confirmations.issueFormToken(state);

    await expect(confirmations.confirm(formToken as string)).resolves.toMatchObject({ name: 'Child Care' });

    await expect(confirmations.confirm(formToken as string)).resolves.toBeUndefined();
    await expect(confirmations.find(state)).resolves.toBeUndefined();
    await expect(confirmations.issueFormToken(state)).resolves.toBeUndefined();
  });

  it('uses the state once, however many form tokens were issued for it', async () => {
    const confirmations = create();
    const { state } = await confirmations.open('user-1', 'Child Care');
    const first = (await confirmations.issueFormToken(state)) as string;
    const second = (await confirmations.issueFormToken(state)) as string;

    await confirmations.confirm(first);

    await expect(confirmations.confirm(second)).resolves.toBeUndefined();
  });

  it('opens a new confirmation once the last one was used', async () => {
    const confirmations = create();
    const { state } = await confirmations.open('user-1', 'Child Care');
    await confirmations.confirm((await confirmations.issueFormToken(state)) as string);

    expect((await confirmations.open('user-1', 'Child Care')).state).not.toBe(state);
  });

  it('expires a confirmation and its form tokens 10 minutes after it opened', async () => {
    let now = Date.now();
    const clock = () => now;
    const confirmations = create({ store: createMemorySignInStore({ now: clock }), now: clock });
    const { state } = await confirmations.open('user-1', 'Child Care');
    now += 9 * 60_000;
    const formToken = (await confirmations.issueFormToken(state)) as string;

    now += 60_000;

    await expect(confirmations.find(state)).resolves.toBeUndefined();
    await expect(confirmations.confirm(formToken)).resolves.toBeUndefined();
  });

  it('refuses a confirmation opened for another environment', async () => {
    const store = createMemorySignInStore();
    const { state } = await create({ store, environment: 'Dev' }).open('user-1', 'Child Care');
    const elsewhere = create({ store, environment: 'UAT' });

    await expect(elsewhere.find(state)).resolves.toBeUndefined();
    await expect(elsewhere.issueFormToken(state)).resolves.toBeUndefined();
  });

  it('cancels with the form token', async () => {
    const confirmations = create();
    const { state } = await confirmations.open('user-1', 'Child Care');
    const formToken = (await confirmations.issueFormToken(state)) as string;

    await confirmations.cancel(formToken);

    await expect(confirmations.find(state)).resolves.toBeUndefined();
    await expect(confirmations.confirm(formToken)).resolves.toBeUndefined();
  });

  it("remembers the tenant created for the caller's name, in any case, and only for that caller", async () => {
    const confirmations = create();

    await confirmations.recordCreated('user-1', 'Child Care', 'tenant-1');

    await expect(confirmations.findCreated('user-1', 'CHILD CARE')).resolves.toBe('tenant-1');
    await expect(confirmations.findCreated('user-2', 'Child Care')).resolves.toBeUndefined();
  });

  it('forgets the tenant created for a name', async () => {
    const confirmations = create();
    await confirmations.recordCreated('user-1', 'Child Care', 'tenant-1');

    await confirmations.forgetCreated('user-1', 'child care');

    await expect(confirmations.findCreated('user-1', 'Child Care')).resolves.toBeUndefined();
  });
});

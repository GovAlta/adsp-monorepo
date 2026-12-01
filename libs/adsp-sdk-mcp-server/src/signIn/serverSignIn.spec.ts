import { UrlElicitationRequiredError } from '@modelcontextprotocol/sdk/types.js';
import { createTokenVerifier } from '../auth';
import {
  AuthTestKit,
  createAuthTestKit,
  IssuedCodeOptions,
  TEST_CORE_REALM,
  TEST_PUBLIC_URL,
  TEST_SERVER_CLIENT_ID,
} from '../fixtures/authTestKit';
import {
  createServerSignIn,
  ServerSignIn,
  ServerSignInOptions,
  ServerTokenRequest,
  SignInFailedError,
  SignInLinkExpiredError,
} from './serverSignIn';
import { createMemorySignInStore } from './store';

const USER_X: ServerTokenRequest = { callerSub: 'user-1', realm: TEST_CORE_REALM, clientId: TEST_SERVER_CLIENT_ID };
const USER_Y: ServerTokenRequest = { ...USER_X, callerSub: 'user-2' };

let kit: AuthTestKit;

beforeAll(async () => {
  kit = await createAuthTestKit();
});

afterAll(() => kit.close());

afterEach(() => kit.setTokenMode('ok'));

function createSignIn(options: Partial<ServerSignInOptions> = {}): ServerSignIn {
  return createServerSignIn({
    accessServiceUrl: kit.accessServiceUrl,
    publicUrl: TEST_PUBLIC_URL,
    verifier: createTokenVerifier({ accessServiceUrl: kit.accessServiceUrl }),
    ...options,
  });
}

async function promptFor(signIn: ServerSignIn, request: ServerTokenRequest) {
  const failure = await signIn.getToken(request).catch((err) => err);
  expect(failure).toBeInstanceOf(UrlElicitationRequiredError);
  const elicitations = (failure as UrlElicitationRequiredError).elicitations;
  const state = new URL(elicitations[0].url).searchParams.get('state') as string;
  return { failure: failure as UrlElicitationRequiredError, elicitations, state };
}

function challengeFor(signIn: ServerSignIn, state: string): string {
  return new URL(signIn.authorizationUrl(state) as string).searchParams.get('code_challenge') as string;
}

async function signInAs(signIn: ServerSignIn, request: ServerTokenRequest, options?: IssuedCodeOptions): Promise<void> {
  const { state } = await promptFor(signIn, request);
  await signIn.completeSignIn(state, kit.issueCode(TEST_CORE_REALM, challengeFor(signIn, state), options));
}

const lastGrantTypes = (since: number) =>
  kit
    .tokenRequests()
    .slice(since)
    .map((form) => form.get('grant_type'));

describe('createServerSignIn', () => {
  it('asks a caller without a token to sign in, with one URL elicitation whose link is also in the message', async () => {
    const { failure, elicitations, state } = await promptFor(createSignIn(), USER_X);

    expect(failure.code).toBe(-32042);
    expect(elicitations).toEqual([
      {
        mode: 'url',
        elicitationId: expect.any(String),
        url: `${TEST_PUBLIC_URL}/oauth/start?state=${state}`,
        message: expect.any(String),
      },
    ]);
    expect(state).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(failure.message).toContain(elicitations[0].url);
  });

  it('reuses the pending sign-in when the caller calls again', async () => {
    const signIn = createSignIn();

    const first = await promptFor(signIn, USER_X);
    const second = await promptFor(signIn, USER_X);

    expect(second.elicitations).toEqual(first.elicitations);
  });

  it("sends the browser to the realm with PKCE S256 and this server's callback", async () => {
    const signIn = createSignIn();
    const { state } = await promptFor(signIn, USER_X);

    const url = new URL(signIn.authorizationUrl(state) as string);

    expect(`${url.origin}${url.pathname}`).toBe(`${kit.issuer(TEST_CORE_REALM)}/protocol/openid-connect/auth`);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: 'code',
      client_id: TEST_SERVER_CLIENT_ID,
      redirect_uri: `${TEST_PUBLIC_URL}/oauth/callback`,
      scope: 'openid',
      state,
      code_challenge: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
      code_challenge_method: 'S256',
    });
  });

  it('keeps the token after sign-in and returns it with the email', async () => {
    const signIn = createSignIn();
    const before = kit.tokenRequests().length;

    await signInAs(signIn, USER_X);
    const token = await signIn.getToken(USER_X);

    expect(token).toEqual({ accessToken: expect.any(String), email: 'user-1@example.test', emailVerified: true });
    const [exchange] = kit.tokenRequests().slice(before);
    expect(exchange.get('redirect_uri')).toBe(`${TEST_PUBLIC_URL}/oauth/callback`);
    expect(exchange.get('client_id')).toBe(TEST_SERVER_CLIENT_ID);
  });

  it('says when the email on the token is not verified', async () => {
    const signIn = createSignIn();

    await signInAs(signIn, USER_X, { claims: { email_verified: false } });

    expect(await signIn.getToken(USER_X)).toMatchObject({ email: 'user-1@example.test', emailVerified: false });
  });

  it('uses each state once', async () => {
    const signIn = createSignIn();
    const { state } = await promptFor(signIn, USER_X);
    const code = kit.issueCode(TEST_CORE_REALM, challengeFor(signIn, state));
    await signIn.completeSignIn(state, code);

    await expect(signIn.completeSignIn(state, code)).rejects.toBeInstanceOf(SignInLinkExpiredError);
    expect(signIn.authorizationUrl(state)).toBeUndefined();
  });

  it('expires a pending sign-in after 10 minutes', async () => {
    let now = Date.now();
    const clock = () => now;
    const signIn = createSignIn({ store: createMemorySignInStore({ now: clock }), now: clock });
    const { state } = await promptFor(signIn, USER_X);
    const code = kit.issueCode(TEST_CORE_REALM, challengeFor(signIn, state));

    now += 10 * 60_000;

    expect(signIn.authorizationUrl(state)).toBeUndefined();
    await expect(signIn.completeSignIn(state, code)).rejects.toBeInstanceOf(SignInLinkExpiredError);
    expect((await promptFor(signIn, USER_X)).state).not.toBe(state);
  });

  it.each([
    ['for another user', { sub: 'user-2' }],
    ['from another client', { azp: 'adsp-cli' }],
  ])('refuses a returned token %s and keeps asking the caller to sign in', async (_description, claims) => {
    const signIn = createSignIn();
    const { state } = await promptFor(signIn, USER_X);
    const code = kit.issueCode(TEST_CORE_REALM, challengeFor(signIn, state), { claims });

    await expect(signIn.completeSignIn(state, code)).rejects.toBeInstanceOf(SignInFailedError);
    await promptFor(signIn, USER_X);
  });

  it("refuses a code exchanged without the pending sign-in's verifier", async () => {
    const signIn = createSignIn();
    const { state } = await promptFor(signIn, USER_X);

    await expect(
      signIn.completeSignIn(state, kit.issueCode(TEST_CORE_REALM, 'another-challenge')),
    ).rejects.toBeInstanceOf(SignInFailedError);
  });

  it("never gives one caller's token to another", async () => {
    const signIn = createSignIn();
    await signInAs(signIn, USER_X);

    await promptFor(signIn, USER_Y);
  });

  it('refreshes a token about to expire once, however many calls need it', async () => {
    const signIn = createSignIn();
    await signInAs(signIn, USER_X, { accessExpiresIn: 10 });
    const before = kit.tokenRequests().length;

    const tokens = await Promise.all([signIn.getToken(USER_X), signIn.getToken(USER_X), signIn.getToken(USER_X)]);

    expect(new Set(tokens.map(({ accessToken }) => accessToken)).size).toBe(1);
    expect(lastGrantTypes(before)).toEqual(['refresh_token']);
  });

  it('asks the caller to sign in again when the refresh is refused', async () => {
    const signIn = createSignIn();
    await signInAs(signIn, USER_X, { accessExpiresIn: 10 });
    kit.setTokenMode('down');

    await promptFor(signIn, USER_X);
    kit.setTokenMode('ok');
    const before = kit.tokenRequests().length;
    await promptFor(signIn, USER_X);

    expect(kit.tokenRequests().length).toBe(before);
  });

  it('asks the caller to sign in again once the token is forgotten', async () => {
    const signIn = createSignIn();
    await signInAs(signIn, USER_X);

    signIn.forget(USER_X.callerSub, USER_X.realm);

    await promptFor(signIn, USER_X);
  });

  it('ends a cancelled sign-in', async () => {
    const signIn = createSignIn();
    const { state } = await promptFor(signIn, USER_X);

    signIn.cancelSignIn(state);

    expect(signIn.authorizationUrl(state)).toBeUndefined();
  });
});

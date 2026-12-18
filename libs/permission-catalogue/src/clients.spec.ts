import { isRedirectUri, validateClientRoleName, validateCreateClientRequest } from './clients';

describe('isRedirectUri', () => {
  it.each(['https://intake.alberta.ca/*', 'https://intake.alberta.ca/callback', 'http://localhost:3000/*'])(
    'accepts %s',
    (uri) => {
      expect(isRedirectUri(uri)).toBe(true);
    },
  );

  it.each(['*', '/callback', 'intake.alberta.ca', 'javascript:alert(1)', 'https://*.alberta.ca/', 'myapp://callback'])(
    'rejects %s',
    (uri) => {
      expect(isRedirectUri(uri)).toBe(false);
    },
  );

  it('rejects a URI longer than 255 characters', () => {
    expect(isRedirectUri(`https://intake.alberta.ca/${'a'.repeat(230)}`)).toBe(false);
  });
});

describe('validateCreateClientRequest', () => {
  const valid = { clientId: 'intake-portal', name: 'Intake Portal', redirectUris: ['https://intake.alberta.ca/*'] };

  it('accepts a client ID, a name and a redirect URI', () => {
    expect(validateCreateClientRequest(valid)).toEqual([]);
  });

  it('rejects an empty client ID and name, and no redirect URI', () => {
    expect(validateCreateClientRequest({ clientId: ' ', name: '', redirectUris: [] })).toEqual([
      { path: 'clientId', message: 'Enter a client ID.' },
      { path: 'name', message: 'Enter a name.' },
      { path: 'redirectUris', message: 'Enter at least one redirect URI.' },
    ]);
  });

  it('rejects a client ID with spaces at the start or end', () => {
    expect(validateCreateClientRequest({ ...valid, clientId: ' intake-portal' })).toEqual([
      { path: 'clientId', message: 'Remove the spaces at the start and end of the client ID.' },
    ]);
  });

  it('rejects a name longer than 255 characters', () => {
    expect(validateCreateClientRequest({ ...valid, name: 'n'.repeat(256) })).toEqual([
      { path: 'name', message: 'The name can have a maximum of 255 characters.' },
    ]);
  });

  it('names each redirect URI that is not valid by its position', () => {
    expect(
      validateCreateClientRequest({ ...valid, redirectUris: ['https://intake.alberta.ca/*', '/callback'] }),
    ).toEqual([
      {
        path: 'redirectUris[1]',
        message:
          "'/callback' is not a valid redirect URI. Enter an http or https URL. Only the last character can be *.",
      },
    ]);
  });
});

describe('validateClientRoleName', () => {
  it('accepts a role name', () => {
    expect(validateClientRoleName('intake-clerk')).toEqual([]);
  });

  it('rejects an empty role name', () => {
    expect(validateClientRoleName('')).toEqual([{ path: 'name', message: 'Enter a role name.' }]);
  });

  it('rejects a role name with spaces at the start or end', () => {
    expect(validateClientRoleName('intake-clerk ')).toEqual([
      { path: 'name', message: 'Remove the spaces at the start and end of the role name.' },
    ]);
  });
});

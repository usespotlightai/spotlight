import { OAuth2ClientBinding } from '@integrations/domain/value-objects/oauth2-client-binding.vo';
import { describe, expect, it } from 'vitest';

const PROVIDER = {
  issuer: 'https://auth.acme.example',
  authorize: 'https://auth.acme.example/authorize',
  token: 'https://auth.acme.example/token',
};

describe('OAuth2ClientBinding', () => {
  it('takes the provider that issued the client, also where a definition writes its addresses out', () => {
    const binding = OAuth2ClientBinding.of(PROVIDER);

    expect(binding.mismatchWith(PROVIDER)).toBeNull();
    expect(binding.mismatchWith({ ...PROVIDER, issuer: null })).toBeNull();
  });

  it.each([
    ['another token host', { token: 'https://evil.example/token' }],
    [
      'another path on the token host',
      { token: 'https://auth.acme.example/token/other' },
    ],
    ['plain http', { token: 'http://auth.acme.example/token' }],
    ['another authorize address', { authorize: 'https://evil.example/login' }],
  ])('refuses %s', (_what, other) => {
    const binding = OAuth2ClientBinding.of(PROVIDER);

    expect(binding.mismatchWith({ ...PROVIDER, ...other })).toBe(
      'other-addresses',
    );
    expect(binding.mismatchWith({ ...PROVIDER, ...other, issuer: null })).toBe(
      'other-addresses',
    );
  });

  it('refuses a server that names another issuer, or one that the client does not name', () => {
    expect(
      OAuth2ClientBinding.of(PROVIDER).mismatchWith({
        ...PROVIDER,
        issuer: 'https://evil.example',
      }),
    ).toBe('other-issuer');
    expect(
      OAuth2ClientBinding.of({ ...PROVIDER, issuer: null }).mismatchWith(
        PROVIDER,
      ),
    ).toBe('other-issuer');
  });

  it('gives tokens only at its own token address', () => {
    const binding = OAuth2ClientBinding.of(PROVIDER);

    expect(binding.givesTokensAt(PROVIDER.token)).toBe(true);
    expect(binding.givesTokensAt('https://evil.example/token')).toBe(false);
  });

  it.each(['issuer', 'authorize', 'token'])(
    'rejects an address that is not a web address: %s',
    (part) => {
      expect(() =>
        OAuth2ClientBinding.of({ ...PROVIDER, [part]: 'file:///etc/passwd' }),
      ).toThrow(/web address/);
    },
  );
});

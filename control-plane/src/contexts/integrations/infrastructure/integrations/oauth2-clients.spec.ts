import { OAuth2ClientBinding } from '@integrations/domain/value-objects/oauth2-client-binding.vo';
import { OAuth2Clients } from '@integrations/infrastructure/integrations/oauth2-clients';
import { describe, expect, it } from 'vitest';

const SLACK = {
  id: 'c-1',
  secret: 's-1',
  authorize: 'https://slack.com/oauth/v2/authorize',
  token: 'https://slack.com/api/oauth.v2.access',
};

describe('OAuth2Clients', () => {
  it('reads the app of an integration from the deployment map', () => {
    const clients = OAuth2Clients.from(JSON.stringify({ slack: SLACK }));

    expect(clients.of('slack')).toEqual({
      id: 'c-1',
      secret: 's-1',
      binding: OAuth2ClientBinding.of({
        issuer: null,
        authorize: SLACK.authorize,
        token: SLACK.token,
      }),
    });
    expect(clients.unboundIntegrations).toEqual([]);
  });

  it('reads an app without addresses, bound to none, and names it', () => {
    const clients = OAuth2Clients.from(
      '{"slack":{"id":"c-1","secret":"s-1"},"docs":{"id":"c-2","secret":"s-2","issuer":"https://auth.docs.example"}}',
    );

    expect(clients.of('slack')?.binding).toBeNull();
    expect(clients.of('docs')?.binding).toBeNull();
    expect(clients.unboundIntegrations).toEqual(['slack', 'docs']);
  });

  it.each([
    ['only its authorize address', { ...SLACK, token: undefined }],
    ['only its token address', { ...SLACK, authorize: undefined }],
    ['an empty token address', { ...SLACK, token: '' }],
    [
      'a token address that is no web address',
      { ...SLACK, token: 'file:///etc/passwd' },
    ],
  ])('rejects an app with %s', (_what, slack) => {
    expect(() => OAuth2Clients.from(JSON.stringify({ slack }))).toThrow(
      /authorize, token/,
    );
  });

  it('has nothing for an integration that the deployment did not register', () => {
    const clients = OAuth2Clients.from('{"slack":{"id":"c-1","secret":"s-1"}}');

    expect(clients.of('linear')).toBeNull();
  });

  it('reads an empty map from an empty value', () => {
    expect(OAuth2Clients.from('').of('slack')).toBeNull();
    expect(OAuth2Clients.from('{}').of('slack')).toBeNull();
  });

  it('rejects a value that is not JSON', () => {
    expect(() => OAuth2Clients.from('not json')).toThrow(/OAUTH_CLIENTS/);
  });

  it('rejects an app missing its id or secret', () => {
    expect(() => OAuth2Clients.from('{"slack":{"id":"c-1"}}')).toThrow(
      /id, secret/,
    );
  });
});

import { allowingOutbound } from '@integrations/infrastructure/outbound/outbound-policy.fake-spec';
import {
  MAX_READ_BYTES,
  SpecFetch,
  type SpecInjection,
  SpecUnauthorized,
} from '@integrations/infrastructure/specs/spec-fetch';
import { headersOf } from '@integrations/integrations.requests.fake-spec';
import { credentialsFor } from '@integrations/integrations.secrets.fake-spec';
import { tokenFor } from '@integrations/integrations.tokens.fake-spec';
import { SecretName } from '@shared-kernel/domain/value-objects/secret-name.vo';
import { describe, expect, it, vi } from 'vitest';

const DESCRIPTION = 'https://specs.example/linear.json';

const GET = {
  url: DESCRIPTION,
  method: 'GET' as const,
  accept: 'application/json',
};

const injection = (over: Partial<SpecInjection> = {}): SpecInjection => ({
  apiHost: 'api.linear.app',
  secrets: [SecretName.of('LINEAR_API_KEY')],
  connection: tokenFor('oauth-token', 'https://api.linear.app'),
  credentials: credentialsFor({
    LINEAR_API_KEY: { host: 'api.linear.app', value: 'lin_api_1' },
  }),
  ...over,
});

const answering = (...replies: Response[]) => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => {
    const reply = replies.shift();

    if (!reply) {
      throw new Error('called once too often');
    }

    return reply;
  });

  return {
    fetch,
    fetching: new SpecFetch(
      allowingOutbound(['specs.example', 'api.linear.app']),
      fetch,
    ),
    headersAt: (call: number) => headersOf(fetch.mock.calls[call]?.[1]),
  };
};

describe('SpecFetch', () => {
  it('reads a spec, and injects nothing for a host that is not the API’s', async () => {
    const { fetching, headersAt } = answering(
      new Response('{"openapi":"3.1.0"}'),
    );

    expect(await fetching.text(GET, injection())).toBe('{"openapi":"3.1.0"}');
    expect(headersAt(0)).toEqual({ accept: 'application/json' });
  });

  it('injects the connection and the secrets for the API’s own host', async () => {
    const { fetching, headersAt } = answering(new Response('{}'));

    await fetching.text(
      {
        ...GET,
        url: 'https://api.linear.app/graphql',
        method: 'POST',
        body: '{}',
      },
      injection(),
    );

    expect(headersAt(0)).toEqual({
      accept: 'application/json',
      'content-type': 'application/json',
      authorization: 'lin_api_1',
    });
  });

  it('reads nothing from an API that the owner of the connection did not agree to', async () => {
    const { fetching, fetch } = answering(new Response('{}'));

    await expect(
      fetching.text(
        { ...GET, url: 'https://api.linear.app/spec.json' },
        injection({ connection: tokenFor('oauth-token') }),
      ),
    ).rejects.toThrow(/did not send the connection token there/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('follows a redirect only to a host the deployment allows, and injects nothing past the API’s host', async () => {
    const moved = answering(
      new Response(null, {
        status: 302,
        headers: { location: 'https://specs.example/v2.json' },
      }),
      new Response('{}'),
    );

    await moved.fetching.text(
      { ...GET, url: 'https://api.linear.app/spec.json' },
      injection({ secrets: [] }),
    );

    expect(moved.headersAt(0).authorization).toBe('Bearer oauth-token');
    expect(moved.headersAt(1).authorization).toBeUndefined();
    expect(moved.fetch.mock.calls[1]?.[0]).toBe(
      'https://specs.example/v2.json',
    );

    const astray = answering(
      new Response(null, {
        status: 301,
        headers: { location: 'https://169.254.169.254/latest' },
      }),
    );

    await expect(astray.fetching.text(GET, injection())).rejects.toThrow(
      /not on the allowed list/,
    );
  });

  it('follows no redirect that takes the token to another host in the address', async () => {
    const { fetching, fetch } = answering(
      new Response(null, {
        status: 302,
        headers: {
          location: 'https://specs.example/v2.json?key=oauth%2Dtoken',
        },
      }),
    );

    await expect(
      fetching.text(
        { ...GET, url: 'https://api.linear.app/spec.json' },
        injection({ secrets: [] }),
      ),
    ).rejects.toThrow(
      'was not read: it was redirected to specs.example with the token of the connection in the address',
    );
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('reads a spec keyed in its query, never taking the key past the API’s host', async () => {
    const keyed = injection({
      connection: null,
      credentials: credentialsFor({
        LINEAR_API_KEY: {
          host: 'api.linear.app',
          location: 'query',
          name: 'key',
          value: 'lin_api_1',
        },
      }),
    });
    const moved = answering(
      new Response(null, {
        status: 302,
        headers: { location: 'https://specs.example/v2.json?key=lin_api_1' },
      }),
      new Response('{}'),
    );

    await moved.fetching.text(
      { ...GET, url: 'https://api.linear.app/spec.json?v=2' },
      keyed,
    );

    expect(moved.fetch.mock.calls[0]?.[0]).toBe(
      'https://api.linear.app/spec.json?v=2&key=lin_api_1',
    );
    expect(moved.headersAt(0).authorization).toBeUndefined();
    expect(moved.fetch.mock.calls[1]?.[0]).toBe(
      'https://specs.example/v2.json?key=[secret]',
    );
  });

  it('will not follow an https redirect to plain http', async () => {
    const { fetching } = answering(
      new Response(null, {
        status: 302,
        headers: { location: 'http://specs.example/v2.json' },
      }),
    );

    await expect(fetching.text(GET, injection())).rejects.toThrow(/plain http/);
  });

  it('requests again without the body after a 303', async () => {
    const { fetching, fetch } = answering(
      new Response(null, {
        status: 303,
        headers: { location: 'https://specs.example/answer.json' },
      }),
      new Response('{}'),
    );

    await fetching.text(
      { ...GET, method: 'POST', body: '{"query":"{}"}' },
      injection(),
    );

    expect(fetch.mock.calls[1]?.[1]).toMatchObject({ method: 'GET' });
    expect(fetch.mock.calls[1]?.[1]?.body).toBeUndefined();
  });

  it('says it could not reach a host that refused the connection', async () => {
    const fetching = new SpecFetch(
      allowingOutbound(['specs.example']),
      async () => {
        throw Object.assign(new TypeError('fetch failed'), {
          cause: Object.assign(new Error('connect ECONNREFUSED'), {
            code: 'ECONNREFUSED',
          }),
        });
      },
    );

    await expect(fetching.text(GET, injection())).rejects.toThrow(
      'could not be read: specs.example: ECONNREFUSED',
    );
  });

  it('blocks a host the deployment does not allow before it sends it anything', async () => {
    const { fetching, fetch } = answering();

    await expect(
      fetching.text(
        { ...GET, url: 'https://elsewhere.example/x' },
        injection(),
      ),
    ).rejects.toThrow(/not on the allowed list/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('says what the host answered when it would not hand the spec over', async () => {
    const { fetching } = answering(new Response('nope', { status: 404 }));

    await expect(fetching.text(GET, injection())).rejects.toThrow(
      'could not be read: specs.example answered 404',
    );
  });

  it('says a host did not accept the credentials, apart from any other error', async () => {
    const { fetching } = answering(new Response('nope', { status: 401 }));

    await expect(fetching.text(GET, injection())).rejects.toBeInstanceOf(
      SpecUnauthorized,
    );
  });

  it('will not read a spec larger than it reads', async () => {
    const { fetching } = answering(
      new Response('{}', {
        headers: { 'content-length': String(MAX_READ_BYTES + 1) },
      }),
    );

    await expect(fetching.text(GET, injection())).rejects.toThrow(
      'is larger than the 64 MB Spotlight reads',
    );
  });
});

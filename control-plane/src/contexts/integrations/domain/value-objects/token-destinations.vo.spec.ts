import { InvalidIntegrationPartError } from '@integrations/domain/exceptions/invalid-integration-part.error';
import { TokenDestinations } from '@integrations/domain/value-objects/token-destinations.vo';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { describe, expect, it } from 'vitest';

const TOKEN_URL = 'https://auth.chat.example/token';

const destinations = TokenDestinations.of({
  origins: [
    'https://api.chat.example/v1/messages',
    'https://files.chat.example:8443',
  ],
  tokenUrl: TOKEN_URL,
});

describe('TokenDestinations', () => {
  it('allow each path on a server they name', () => {
    expect(destinations.allow('https://api.chat.example/v2/other?a=1')).toBe(
      true,
    );
    expect(destinations.allow('https://API.chat.example:443/')).toBe(true);
    expect(destinations.allow('https://files.chat.example:8443/f')).toBe(true);
  });

  it.each([
    ['another host', 'https://other.example/'],
    ['a sub-domain', 'https://eu.api.chat.example/'],
    ['the domain above', 'https://chat.example/'],
    ['another port', 'https://api.chat.example:8443/'],
    ['the same host over plain http', 'http://api.chat.example/'],
    ['plain http at the port of https', 'http://api.chat.example:443/'],
    [
      'a host in the place of the user',
      'https://api.chat.example@other.example/',
    ],
    ['an address of another kind', 'file:///api.chat.example'],
    ['no address', 'api.chat.example'],
  ])('do not allow %s', (_case, url) => {
    expect(destinations.allow(url)).toBe(false);
  });

  it('allow a refresh only at the same address, to the letter', () => {
    for (const discoveredAt of [null, 'https://api.chat.example/mcp']) {
      expect(destinations.allowRefreshAt(TOKEN_URL, discoveredAt)).toBe(true);
      expect(destinations.allowRefreshAt(`${TOKEN_URL}/v2`, discoveredAt)).toBe(
        false,
      );
      expect(
        destinations.allowRefreshAt(
          'https://api.chat.example/v1',
          discoveredAt,
        ),
      ).toBe(false);
    }
  });

  it('allow a refresh at an address that is not known yet only where an agreed server names it, and later only there', () => {
    const discovered = TokenDestinations.of({
      origins: ['https://mcp.chat.example'],
      tokenUrl: null,
    });

    const server = 'https://mcp.chat.example/mcp';

    expect(discovered.allowRefreshAt(TOKEN_URL, server)).toBe(true);
    expect(
      discovered.allowRefreshAt(TOKEN_URL, 'https://other.example/mcp'),
    ).toBe(false);
    expect(
      discovered
        .refreshingAt(TOKEN_URL)
        .allowRefreshAt('https://other.example/token', server),
    ).toBe(false);
  });

  it('allow no address that is written out where none was known, and name it', () => {
    const discovered = TokenDestinations.of({
      origins: ['https://mcp.chat.example'],
      tokenUrl: null,
    });

    expect(discovered.allowRefreshAt(TOKEN_URL, null)).toBe(false);
    expect(discovered.hostRefusedForRefresh(TOKEN_URL)).toBe(
      'auth.chat.example',
    );
    expect(discovered.refreshingAt(TOKEN_URL).beyond(discovered)).toEqual([
      'auth.chat.example',
    ]);
    expect(
      discovered
        .refreshingAt('https://mcp.chat.example/token')
        .beyond(discovered),
    ).toEqual(['https://mcp.chat.example/token']);
  });

  it('allow nothing where there are none', () => {
    expect(
      TokenDestinations.nowhere().allowRefreshAt(
        TOKEN_URL,
        'https://api.chat.example/',
      ),
    ).toBe(false);
    expect(TokenDestinations.nowhere().allow('https://api.chat.example/')).toBe(
      false,
    );
  });

  it('are the same whatever the order and the paths they were named with', () => {
    const same = TokenDestinations.of({
      origins: [
        'https://files.chat.example:8443/x',
        'https://api.chat.example',
        'https://api.chat.example/y',
      ],
      tokenUrl: TOKEN_URL,
    });

    expect(same.equals(destinations)).toBe(true);
    expect(same.equals(same.refreshingAt('https://other.example/token'))).toBe(
      false,
    );
    expect(same.equals(TokenDestinations.nowhere())).toBe(false);
  });

  it('take only web addresses', () => {
    const wrong = { origins: ['chat.example'], tokenUrl: null };

    expect(() => TokenDestinations.of(wrong)).toThrow(
      InvalidIntegrationPartError,
    );
    expect(() => TokenDestinations.rehydrate(wrong)).toThrow(
      InconsistentStateError,
    );
  });

  it('names what is new for the person: the host, or the full address of a server they know', () => {
    const agreed = TokenDestinations.of({
      origins: ['https://api.example.com'],
      tokenUrl: 'https://api.example.com/token',
    });
    const now = (origins: string[], tokenUrl: string) =>
      TokenDestinations.of({ origins, tokenUrl }).beyond(agreed);

    expect(
      now(['https://api.example.com'], 'https://api.example.com/token'),
    ).toEqual([]);
    expect(
      now(
        [
          'https://api.example.com',
          'https://files.example.com',
          'https://api.example.com:8443',
          'http://api.example.com',
        ],
        'https://api.example.com/token',
      ),
    ).toEqual([
      'files.example.com',
      'api.example.com:8443',
      'http://api.example.com',
    ]);
    expect(
      now(['https://api.example.com'], 'https://api.example.com/v2/token'),
    ).toEqual(['https://api.example.com/v2/token']);
    expect(
      now(['https://api.example.com'], 'https://login.example.com/token'),
    ).toEqual(['login.example.com']);
  });

  it('still have their own token address where a server they allow names another one', () => {
    const server = 'https://api.chat.example/mcp';
    const other = 'https://other.example/token';

    expect(destinations.agreedInsteadOf(other, server)).toBe(TOKEN_URL);
    expect(destinations.agreedInsteadOf(TOKEN_URL, server)).toBeNull();
    expect(
      destinations.agreedInsteadOf(other, 'https://other.example/mcp'),
    ).toBeNull();
  });
});

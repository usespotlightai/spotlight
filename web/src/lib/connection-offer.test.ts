import { describe, expect, it } from 'vitest';

import type { ConnectionOfferResponseDto } from '@/lib/api';
import {
  agreedTo,
  formatChangedBy,
  newFirst,
  readableServer,
} from '@/lib/connection-offer';

describe('readableServer', () => {
  it('shows the host, its port, and that a server is not https', () => {
    expect(readableServer('https://api.example.com/token')).toBe(
      'api.example.com',
    );
    expect(readableServer('https://api.example.com:8443')).toBe(
      'api.example.com:8443',
    );
    expect(readableServer('http://api.example.com')).toBe(
      'http://api.example.com',
    );
  });
});

describe('newFirst', () => {
  const offer = {
    integration: 'linear',
    name: 'Linear',
    owner: 'team' as const,
    changedBy: null,
    changedAt: null,
    servers: [
      { origin: 'https://a.example', added: false },
      { origin: 'https://b.example', added: true },
      { origin: 'https://c.example', added: false },
    ],
    authorizeUrl: 'https://a.example/authorize',
    tokenUrl: 'https://a.example/token',
    tokenUrlAdded: false,
    scopes: [],
  };
  const marked = (shown: ConnectionOfferResponseDto) =>
    shown.servers.map((each) => `${each.origin}${each.added ? ' new' : ''}`);

  it('puts what is new first', () => {
    expect(marked(newFirst(offer, null))).toEqual([
      'https://b.example new',
      'https://a.example',
      'https://c.example',
    ]);
    expect(newFirst(offer, null).tokenUrlAdded).toBe(false);
  });

  it('marks what the person had not seen when they agreed', () => {
    const seen = {
      ...agreedTo(offer),
      servers: ['https://a.example', 'https://b.example'],
      tokenUrl: 'https://a.example/earlier',
    };

    expect(marked(newFirst(offer, seen))).toEqual([
      'https://b.example new',
      'https://c.example new',
      'https://a.example',
    ]);
    expect(newFirst(offer, seen).tokenUrlAdded).toBe(true);
    expect(newFirst(offer, agreedTo(offer)).tokenUrlAdded).toBe(false);
  });
});

describe('formatChangedBy', () => {
  it('says who changed the integration last, and when', () => {
    const changedAt = '2026-10-05T12:00:00.000Z';

    expect(formatChangedBy({ changedBy: 'Bob', changedAt })).toBe(
      'Bob, October 5, 2026',
    );
    expect(formatChangedBy({ changedBy: null, changedAt })).toBe(
      'Someone who left, October 5, 2026',
    );
    expect(formatChangedBy({ changedBy: null, changedAt: null })).toBeNull();
  });
});

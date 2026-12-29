import { BoundHost } from '@secrets/domain/value-objects/bound-host.vo';
import { describe, expect, it } from 'vitest';

const host = BoundHost.of('sentry.acme.com');

describe('BoundHost', () => {
  it.each([
    'https://sentry.acme.com/api/0/',
    'https://sentry.acme.com:443/api/0/',
    'https://SENTRY.acme.com/api/0/',
  ])('serves its host over https on port 443: %s', (url) => {
    expect(host.serves(new URL(url))).toBe(true);
    expect(host.isMissedByPort(new URL(url))).toBe(false);
  });

  it.each([
    'https://sentry.acme.com:8443/api/0/',
    'https://sentry.acme.com:80',
  ])(
    'serves no other port of its host, and says that the port is why: %s',
    (url) => {
      expect(host.serves(new URL(url))).toBe(false);
      expect(host.isMissedByPort(new URL(url))).toBe(true);
    },
  );

  it.each([
    'http://sentry.acme.com/',
    'http://sentry.acme.com:443/',
    'http://sentry.acme.com:8443/',
    'https://acme.com/',
    'https://acme.com:8443/',
    'https://eu.sentry.acme.com:8443/',
  ])('is not missed by the port alone at another address: %s', (url) => {
    expect(host.serves(new URL(url))).toBe(false);
    expect(host.isMissedByPort(new URL(url))).toBe(false);
  });
});

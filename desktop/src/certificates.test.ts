import { X509Certificate } from 'node:crypto';
import { getCACertificates } from 'node:tls';

import { describe, expect, it } from 'vitest';

import { trustSystemCertificates } from './certificates';

const fingerprints = (pems: readonly string[]): Set<string> =>
  new Set(pems.map((each) => new X509Certificate(each).fingerprint256));

describe('trustSystemCertificates', () => {
  it('trusts the certificates of the operating system as well as the ones Node trusted before', () => {
    const before = fingerprints(getCACertificates('default'));

    trustSystemCertificates();

    const trusted = fingerprints(getCACertificates('default'));
    const wanted = [...before, ...fingerprints(getCACertificates('system'))];
    expect(wanted.filter((each) => !trusted.has(each))).toEqual([]);
  });
});

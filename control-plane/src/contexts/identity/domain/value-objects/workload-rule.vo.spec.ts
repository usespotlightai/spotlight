import { InvalidOidcTrustError } from '@identity/domain/exceptions/invalid-oidc-trust.error';
import { WorkloadRule } from '@identity/domain/value-objects/workload-rule.vo';
import type { WorkloadClaims } from '@shared-kernel/domain/value-objects/workload-claims.vo';
import { describe, expect, it } from 'vitest';

const GITHUB = 'https://token.actions.githubusercontent.com';

const rule = (
  over: Partial<{
    issuer: string;
    audience: string;
    subject: string;
    claims: Record<string, string>;
  }> = {},
) =>
  WorkloadRule.of({
    issuer: GITHUB,
    audience: 'spotlight',
    subject: 'repo:acme/platform:ref:refs/heads/main',
    claims: {},
    ...over,
  });

const workload = (over: Partial<WorkloadClaims> = {}): WorkloadClaims => ({
  issuer: GITHUB,
  subject: 'repo:acme/platform:ref:refs/heads/main',
  audiences: ['spotlight'],
  customClaims: {
    repository: 'acme/platform',
    ref: 'refs/heads/main',
    environment: 'production',
  },
  ...over,
});

describe('WorkloadRule', () => {
  it('matches a workload from its issuer, for its audience, with its subject', () => {
    expect(rule().matches(workload())).toBe(true);
  });

  it('matches nothing another issuer signed, or signed for another audience', () => {
    expect(rule().matches(workload({ issuer: 'https://gitlab.com' }))).toBe(
      false,
    );
    expect(rule().matches(workload({ audiences: ['sts.amazonaws.com'] }))).toBe(
      false,
    );
  });

  it('lets * match any run of characters', () => {
    const everyBranch = rule({
      subject: 'repo:acme/platform:ref:refs/heads/*',
    });

    expect(everyBranch.matches(workload())).toBe(true);
    expect(
      everyBranch.matches(
        workload({ subject: 'repo:acme/platform:ref:refs/heads/release/1' }),
      ),
    ).toBe(true);
    expect(
      everyBranch.matches(
        workload({ subject: 'repo:acme/platform:pull_request' }),
      ),
    ).toBe(false);
    expect(
      rule({ subject: 'repo:acme/*' }).matches(
        workload({ subject: 'repo:acme/api:environment:production' }),
      ),
    ).toBe(true);
  });

  it('treats every other character in a pattern as itself', () => {
    expect(
      rule({ subject: 'repo:acme/platform.io:ref:refs/heads/main' }).matches(
        workload({ subject: 'repo:acme/platformxio:ref:refs/heads/main' }),
      ),
    ).toBe(false);
  });

  it('requires every claim it names to be carried and to match', () => {
    const production = rule({
      subject: 'repo:acme/platform:environment:*',
      claims: { environment: 'production', ref: 'refs/heads/*' },
    });

    expect(
      production.matches(
        workload({ subject: 'repo:acme/platform:environment:production' }),
      ),
    ).toBe(true);
    expect(
      production.matches(
        workload({
          subject: 'repo:acme/platform:environment:staging',
          customClaims: { environment: 'staging', ref: 'refs/heads/main' },
        }),
      ),
    ).toBe(false);
    expect(
      production.matches(
        workload({
          subject: 'repo:acme/platform:environment:production',
          customClaims: { environment: 'production' },
        }),
      ),
    ).toBe(false);
  });

  it('finds no claim among what every object inherits', () => {
    expect(
      rule({ claims: { constructor: '*' } }).matches(
        workload({ customClaims: {} }),
      ),
    ).toBe(false);
  });

  it('rejects a subject that would match every owner its issuer signs for', () => {
    for (const open of ['*', '**', 'repo:*', '*:*', 'repo:ac*/platform:*']) {
      expect(() => rule({ subject: open })).toThrow(InvalidOidcTrustError);
    }
    expect(() =>
      rule({ subject: '*', claims: { repository: 'acme/platform' } }),
    ).toThrow(InvalidOidcTrustError);
    expect(rule({ subject: 'repo:acme/*' }).subject.value).toBe('repo:acme/*');
    expect(
      rule({ subject: 'repository_owner_id:42:repository_id:7' }).subject.value,
    ).toBe('repository_owner_id:42:repository_id:7');
  });

  it.each([
    'repo:acme/*',
    'repo:acme/platform:*',
    'repo:octo-org@123456/*',
    'https://acme.example/*',
    'spiffe://acme.example/ci/*',
    'organization:acme:*',
    'repository_owner:acme:*',
    'repository_owner_id:42:repository_id:*',
  ])('takes %s, which names one owner in full', (subject) => {
    expect(rule({ subject }).subject.value).toBe(subject);
  });

  it.each([
    'https://*',
    'https://acme*',
    'https:///*',
    'https:/*',
    'spiffe://*',
    '/*',
    'repo:/*',
    'organization:*',
    'organization:ac*',
    'organization::*',
    'repository_owner_id:4*',
    'environment:production:*',
    'my_organization:acme:*',
  ])('rejects %s, but reads it when stored, and matches nothing', (subject) => {
    expect(() => rule({ subject })).toThrow(
      'must name one owner in full before any *, as in repo:acme/*, organization:acme:* or https://acme.example/*',
    );

    const stored = WorkloadRule.stored({
      issuer: GITHUB,
      audience: 'spotlight',
      subject,
      claims: {},
    });

    expect(stored.subject.value).toBe(subject);
    expect(
      stored.matches(workload({ subject: subject.replaceAll('*', 'acme/x') })),
    ).toBe(false);
  });

  it('matches wildcards without backtracking through the claim at every *', () => {
    const many = rule({ subject: `repo:acme/${'*a'.repeat(100)}b` });
    const started = Date.now();

    expect(
      many.matches(workload({ subject: `repo:acme/${'a'.repeat(250)}` })),
    ).toBe(false);
    expect(Date.now() - started).toBeLessThan(200);
    expect(
      rule({ subject: 'repo:acme/*:ref:*/main' }).matches(
        workload({ subject: 'repo:acme/api:ref:refs/heads/main' }),
      ),
    ).toBe(true);
    expect(
      rule({ subject: 'repo:acme/*:ref:*/main' }).matches(
        workload({ subject: 'repo:acme/api:ref:refs/heads/maint' }),
      ),
    ).toBe(false);
  });

  it('rejects claims the token already answers for, or that are not claim names', () => {
    expect(() => rule({ claims: { sub: 'x' } })).toThrow(InvalidOidcTrustError);
    expect(() => rule({ claims: { 'job-workflow': 'x' } })).toThrow(
      InvalidOidcTrustError,
    );
  });

  it('rejects an issuer that is not https, save on this machine', () => {
    expect(() => rule({ issuer: 'http://issuer.example' })).toThrow(
      InvalidOidcTrustError,
    );
    expect(() => rule({ issuer: `${GITHUB}?x=1` })).toThrow(
      InvalidOidcTrustError,
    );
    expect(rule({ issuer: 'http://127.0.0.1:8080' }).issuer.value).toBe(
      'http://127.0.0.1:8080',
    );
  });

  it('is equal to a rule naming the same claims in another order', () => {
    expect(
      rule({ claims: { ref: 'a', repository: 'b' } }).equals(
        rule({ claims: { repository: 'b', ref: 'a' } }),
      ),
    ).toBe(true);
    expect(
      rule({ claims: { ref: 'a' } }).equals(rule({ claims: { ref: 'b' } })),
    ).toBe(false);
  });
});

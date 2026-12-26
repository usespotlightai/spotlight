import { InvalidOidcTrustError } from '@identity/domain/exceptions/invalid-oidc-trust.error';
import { ClaimPattern } from '@identity/domain/value-objects/claim-pattern.vo';
import { OidcAudience } from '@identity/domain/value-objects/oidc-audience.vo';
import { OidcIssuer } from '@identity/domain/value-objects/oidc-issuer.vo';
import type { WorkloadClaims } from '@shared-kernel/domain/value-objects/workload-claims.vo';

const CLAIM_NAME = /^[a-z][a-z0-9_]{0,63}$/;

const REGISTERED = new Set(['iss', 'sub', 'aud', 'exp', 'nbf', 'iat', 'jti']);

const MAX_CLAIMS = 16;

const SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;

// The owner ends at the first /, as in repo:acme/ or acme.example/.
const OWNER_BEFORE_SLASH = /^[^/]*[^/:]\//;

// How Buildkite and GitHub name the owner alone.
const OWNER_AFTER_PREFIX =
  /^(?:organization|repository_owner|repository_owner_id):[^:]+:/;

interface RuleInput {
  readonly issuer: string;
  readonly audience: string;
  readonly subject: string;
  readonly claims: Readonly<Record<string, string>>;
}

export class WorkloadRule {
  private readonly kind = 'workload-rule';

  private constructor(
    readonly issuer: OidcIssuer,
    readonly audience: OidcAudience,
    readonly subject: ClaimPattern,
    private readonly claimed: ReadonlyMap<string, ClaimPattern>,
  ) {}

  static claimNameOf(raw: string): string {
    if (!CLAIM_NAME.test(raw) || REGISTERED.has(raw)) {
      throw new InvalidOidcTrustError(
        'claims',
        `must be lowercase letters, digits and underscores, other than ${[...REGISTERED].join(', ')}, as in workflow_ref`,
      );
    }

    return raw;
  }

  static of(input: RuleInput): WorkloadRule {
    const rule = WorkloadRule.stored(input);

    rule.assertNamesAnOwner();

    return rule;
  }

  // Older rules may name no owner. They can still be read, but match nothing.
  static stored(input: RuleInput): WorkloadRule {
    const customClaims = Object.entries(input.claims);

    if (customClaims.length > MAX_CLAIMS) {
      throw new InvalidOidcTrustError(
        'claims',
        `must name at most ${MAX_CLAIMS} claims`,
      );
    }

    const claimed = new Map(
      customClaims.map(([name, pattern]): [string, ClaimPattern] => [
        WorkloadRule.claimNameOf(name),
        ClaimPattern.of(pattern, `claims.${name}`),
      ]),
    );

    return new WorkloadRule(
      OidcIssuer.of(input.issuer),
      OidcAudience.of(input.audience),
      ClaimPattern.of(input.subject),
      claimed,
    );
  }

  get namesAnOwner(): boolean {
    const start = this.subject.literalStart.replace(SCHEME, '');

    return (
      this.subject.isExact ||
      OWNER_BEFORE_SLASH.test(start) ||
      OWNER_AFTER_PREFIX.test(start)
    );
  }

  assertNamesAnOwner(): void {
    if (!this.namesAnOwner) {
      throw new InvalidOidcTrustError(
        'subject',
        'must name one owner in full before any *, as in repo:acme/*, organization:acme:* or https://acme.example/*',
      );
    }
  }

  get claims(): Readonly<Record<string, string>> {
    return Object.fromEntries(
      [...this.claimed].map(([name, pattern]) => [name, pattern.value]),
    );
  }

  matches(workload: WorkloadClaims): boolean {
    const customClaims = new Map(Object.entries(workload.customClaims));

    return (
      this.namesAnOwner &&
      this.issuer.issued(workload.issuer) &&
      this.audience.among(workload.audiences) &&
      this.subject.matches(workload.subject) &&
      [...this.claimed].every(([name, pattern]) => {
        const claimed = customClaims.get(name);

        return typeof claimed === 'string' && pattern.matches(claimed);
      })
    );
  }

  equals(other: WorkloadRule): boolean {
    return (
      other instanceof WorkloadRule &&
      this.issuer.equals(other.issuer) &&
      this.audience.equals(other.audience) &&
      this.subject.equals(other.subject) &&
      this.claimed.size === other.claimed.size &&
      [...this.claimed].every(
        ([name, pattern]) => other.claimed.get(name)?.equals(pattern) ?? false,
      )
    );
  }
}

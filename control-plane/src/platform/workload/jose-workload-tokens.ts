import { fieldOf } from '@platform/json/field-of';
import { CLOCK_TOLERANCE_S } from '@platform/time/clock-tolerance';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type {
  ExpectedWorkload,
  WorkloadTokensPort,
} from '@shared-kernel/application/ports/workload-tokens.port';
import type { WorkloadClaims } from '@shared-kernel/domain/value-objects/workload-claims.vo';
import {
  createRemoteJWKSet,
  customFetch,
  type JWTPayload,
  type JWTVerifyGetKey,
  jwtVerify,
} from 'jose';

type Fetch = typeof globalThis.fetch;

const DISCOVERY_PATH = '/.well-known/openid-configuration';

const KEYS_CACHE_MS = 60 * 60_000;

const TIMEOUT_MS = 5_000;

const ALGORITHMS = ['RS256', 'RS384', 'RS512', 'ES256', 'ES384', 'PS256'];

const REGISTERED = new Set(['iss', 'sub', 'aud', 'exp', 'nbf', 'iat', 'jti']);

const customClaimsIn = (payload: JWTPayload): Record<string, string> =>
  Object.fromEntries(
    Object.entries(payload).filter(
      (entry): entry is [string, string] =>
        !REGISTERED.has(entry[0]) && typeof entry[1] === 'string',
    ),
  );

interface Discovered {
  readonly keys: JWTVerifyGetKey;
  readonly urls: readonly string[];
  readonly until: number;
}

export class JoseWorkloadTokens implements WorkloadTokensPort {
  readonly #discovered = new Map<string, Discovered>();

  constructor(
    private readonly logger: LoggerPort,
    private readonly fetch: Fetch,
    private readonly check: (url: string) => void,
  ) {}

  async verify(
    token: string,
    expected: ExpectedWorkload,
  ): Promise<WorkloadClaims | null> {
    try {
      const { payload } = await jwtVerify(
        token,
        await this.keysOf(expected.issuer),
        {
          issuer: expected.issuer,
          audience: expected.audience,
          algorithms: ALGORITHMS,
          clockTolerance: CLOCK_TOLERANCE_S,
          requiredClaims: ['sub', 'exp'],
        },
      );

      return {
        issuer: String(payload.iss),
        subject: String(payload.sub),
        audiences: [payload.aud ?? []].flat(),
        customClaims: customClaimsIn(payload),
      };
    } catch (error) {
      this.logger.warn(
        {
          issuer: expected.issuer,
          reason: error instanceof Error ? error.message : String(error),
        },
        'Rejected a workload token',
      );

      return null;
    }
  }

  private async keysOf(issuer: string): Promise<JWTVerifyGetKey> {
    const cached = this.#discovered.get(issuer);

    if (cached && cached.until > Date.now()) {
      for (const url of cached.urls) {
        this.check(url);
      }

      return cached.keys;
    }

    const discovery = `${issuer.replace(/\/+$/, '')}${DISCOVERY_PATH}`;
    const response = await this.fetch(discovery, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: 'error',
    });

    if (!response.ok) {
      throw new Error(`${issuer} returned ${response.status} for discovery`);
    }

    const document: unknown = await response.json();
    const jwksUri = fieldOf(document, 'jwks_uri');

    if (fieldOf(document, 'issuer') !== issuer || typeof jwksUri !== 'string') {
      throw new Error(`${issuer} does not describe itself as that issuer`);
    }

    const keys = createRemoteJWKSet(new URL(jwksUri), {
      timeoutDuration: TIMEOUT_MS,
      [customFetch]: this.fetch,
    });

    this.#discovered.set(issuer, {
      keys,
      urls: [discovery, jwksUri],
      until: Date.now() + KEYS_CACHE_MS,
    });

    return keys;
  }
}

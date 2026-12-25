import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

import type { ConnectionOwnerKind } from '@integrations/domain/value-objects/connection-owner.vo';
import type { TokenDestinations } from '@integrations/domain/value-objects/token-destinations.vo';

const LIVES_MS = 10 * 60 * 1000;

interface Payload {
  readonly teamId: string;
  readonly integration: string;
  readonly by: string;
  readonly owner: ConnectionOwnerKind;
  readonly returnTo: string | null;
  readonly agreement: string;
  readonly nonce: string;
  readonly exp: number;
}

const isPayload = (value: unknown): value is Payload =>
  typeof value === 'object' &&
  value !== null &&
  'teamId' in value &&
  typeof value.teamId === 'string' &&
  'integration' in value &&
  typeof value.integration === 'string' &&
  'by' in value &&
  typeof value.by === 'string' &&
  'exp' in value &&
  typeof value.exp === 'number' &&
  'nonce' in value &&
  typeof value.nonce === 'string' &&
  value.nonce.length > 0 &&
  'owner' in value &&
  (value.owner === 'team' || value.owner === 'person') &&
  'returnTo' in value &&
  (value.returnTo === null || typeof value.returnTo === 'string') &&
  'agreement' in value &&
  typeof value.agreement === 'string';

export interface OAuth2Intent {
  readonly teamId: string;
  readonly integration: string;
  readonly by: string;
  readonly owner: ConnectionOwnerKind;
  readonly returnTo: string | null;
  // Stands for the servers and the token address that the person agreed to. The list itself would make the address of the sign-in page too long, and the service would read it.
  readonly agreement: string;
  readonly nonce: string;
}

export interface OpenedOAuth2Intent extends OAuth2Intent {
  readonly expiresAt: Date;
}

export interface SignedOAuth2State {
  readonly token: string;
  readonly expiresAt: Date;
}

export class OAuth2State {
  constructor(
    private readonly secret: string,
    private readonly now: () => number = Date.now,
  ) {}

  sign(intent: OAuth2Intent): SignedOAuth2State {
    const payload: Payload = {
      teamId: intent.teamId,
      integration: intent.integration,
      by: intent.by,
      owner: intent.owner,
      returnTo: intent.returnTo,
      agreement: intent.agreement,
      nonce: intent.nonce,
      exp: this.now() + LIVES_MS,
    };

    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');

    return {
      token: `${body}.${this.mac(body)}`,
      expiresAt: new Date(payload.exp),
    };
  }

  open(token: string): OpenedOAuth2Intent | null {
    const [body, mac] = token.split('.');

    if (!body || !mac || !this.isAuthentic(body, mac)) {
      return null;
    }

    let payload: unknown;

    try {
      payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    } catch {
      return null;
    }

    if (!isPayload(payload) || payload.exp < this.now()) {
      return null;
    }

    return {
      teamId: payload.teamId,
      integration: payload.integration,
      by: payload.by,
      owner: payload.owner,
      returnTo: payload.returnTo,
      agreement: payload.agreement,
      nonce: payload.nonce,
      expiresAt: new Date(payload.exp),
    };
  }

  verifierFor(nonce: string): string {
    return createHmac('sha256', this.secret)
      .update(`pkce:${nonce}`)
      .digest('base64url');
  }

  // The same for the same servers, in whatever order they are named.
  static agreementOf(agreed: TokenDestinations): string {
    return createHash('sha256')
      .update(JSON.stringify([[...agreed.origins].sort(), agreed.tokenUrl]))
      .digest('base64url');
  }

  static challengeOf(verifier: string): string {
    return createHash('sha256').update(verifier).digest('base64url');
  }

  private mac(body: string): string {
    return createHmac('sha256', this.secret).update(body).digest('base64url');
  }

  private isAuthentic(body: string, mac: string): boolean {
    const wanted = Buffer.from(this.mac(body));
    const received = Buffer.from(mac);

    return (
      wanted.length === received.length && timingSafeEqual(wanted, received)
    );
  }
}

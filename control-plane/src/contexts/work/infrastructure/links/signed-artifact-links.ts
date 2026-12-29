import { createHmac, timingSafeEqual } from 'node:crypto';

import type {
  ArtifactLink,
  ArtifactLinksPort,
} from '@work/application/ports/artifact-links.port';

const LIVES_MS = 15 * 60 * 1000;

const PURPOSE = 'artifact-content:';

interface Payload extends ArtifactLink {
  readonly exp: number;
}

const isPayload = (value: unknown): value is Payload =>
  typeof value === 'object' &&
  value !== null &&
  'artifactId' in value &&
  typeof value.artifactId === 'string' &&
  'version' in value &&
  typeof value.version === 'number' &&
  'viewerId' in value &&
  typeof value.viewerId === 'string' &&
  'download' in value &&
  typeof value.download === 'boolean' &&
  'exp' in value &&
  typeof value.exp === 'number';

export class SignedArtifactLinks implements ArtifactLinksPort {
  constructor(
    private readonly secret: string,
    // The path of the route that opens a token.
    private readonly path: string,
    private readonly now: () => number = Date.now,
  ) {}

  sign(link: ArtifactLink): { readonly url: string; readonly expiresAt: Date } {
    const payload: Payload = {
      artifactId: link.artifactId,
      version: link.version,
      viewerId: link.viewerId,
      download: link.download,
      exp: this.now() + LIVES_MS,
    };
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');

    return {
      url: `${this.path}/${body}.${this.mac(body)}`,
      expiresAt: new Date(payload.exp),
    };
  }

  open(token: string): ArtifactLink | null {
    const [body, mac, ...rest] = token.split('.');

    if (!body || !mac || rest.length > 0 || !this.isAuthentic(body, mac)) {
      return null;
    }

    const payload = this.payloadOf(body);

    return payload && payload.exp >= this.now()
      ? {
          artifactId: payload.artifactId,
          version: payload.version,
          viewerId: payload.viewerId,
          download: payload.download,
        }
      : null;
  }

  private payloadOf(body: string): Payload | null {
    try {
      const payload: unknown = JSON.parse(
        Buffer.from(body, 'base64url').toString('utf8'),
      );

      return isPayload(payload) ? payload : null;
    } catch {
      return null;
    }
  }

  // The same secret signs other things, so the purpose is signed too.
  private mac(body: string): string {
    return createHmac('sha256', this.secret)
      .update(`${PURPOSE}${body}`)
      .digest('base64url');
  }

  private isAuthentic(body: string, mac: string): boolean {
    const wanted = Buffer.from(this.mac(body));
    const received = Buffer.from(mac);

    return (
      wanted.length === received.length && timingSafeEqual(wanted, received)
    );
  }
}

import { generateKeyPairSync, type KeyObject, sign } from 'node:crypto';

import { unscoped } from '@identity/application/ports/workspace-outbound-scope.fake-spec';
import { DeliveryTokenOutOfTimeError } from '@integrations/application/errors/delivery-token-out-of-time.error';
import { callingNothing } from '@integrations/application/ports/lookup-calls.fake-spec';
import { unverified } from '@integrations/application/ports/webhook-provider.fake-spec';
import {
  compileIntegration,
  type ReadableIntegration,
} from '@integrations/infrastructure/integrations/integration.compile';
import type { JwksResolver } from '@integrations/infrastructure/integrations/jwks';
import { WebhookRuntime } from '@integrations/infrastructure/integrations/webhook.runtime';
import type { HttpOutbound } from '@integrations/infrastructure/outbound/http-outbound';
import { unlimited } from '@integrations/infrastructure/outbound/outbound-limits.fake-spec';
import {
  credentialsFor,
  signingFor,
} from '@integrations/integrations.secrets.fake-spec';
import { CelExpressionEngine } from '@platform/expressions/cel-expression.engine';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';

const expressions = new CelExpressionEngine();

const WORKSPACE = WorkspaceId.of('ws_1');
const NOW = 1_700_000_000;

const compiled = (text: string): ReadableIntegration => {
  const read = compileIntegration(parseYaml(text), expressions);
  if (!read.ok) {
    throw new Error(read.problems.map((each) => each.reason).join(', '));
  }
  return read.readable;
};

const EVENT = `
  events:
    - when: '\${{ true }}'
      raise:
        happening: x.thing
        label: A thing
        summary: A thing happened.
        marks:
          - kind: x.thing
            value: '\${{ "one" }}'
`;

const raw = (body: unknown) => Buffer.from(JSON.stringify(body));

const NO_KEYS: JwksResolver = { keys: async () => new Map() };

const runtimeOf = (
  readable: ReadableIntegration,
  jwks: JwksResolver = NO_KEYS,
) =>
  new WebhookRuntime(
    readable,
    WORKSPACE,
    signingFor(),
    { now: () => new Date(NOW * 1000), sleep: async () => {} },
    jwks,
    partial<HttpOutbound>({}),
    credentialsFor(),
    unlimited,
    unscoped,
    async () => null,
    () => callingNothing,
  );

describe('verifying an ed25519 signature', () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const der = publicKey.export({ type: 'spki', format: 'der' });
  const hex = der.subarray(der.length - 32).toString('hex');

  const DISCORD = `
integration: x
webhook:
  verify:
    asymmetric:
      algorithm: ed25519
      key: ${hex}
      header: x-signature-ed25519
      signed: '\${{ headers["x-signature-timestamp"] + raw }}'
${EVENT}`;

  const runtime = () => runtimeOf(compiled(DISCORD));

  const signed = (body: unknown, ts = '170') => {
    const message = Buffer.concat([Buffer.from(ts), raw(body)]);
    return {
      headers: {
        'x-signature-ed25519': sign(null, message, privateKey).toString('hex'),
        'x-signature-timestamp': ts,
      },
      body,
      raw: raw(body),
    };
  };

  it('takes one the service really signed', async () => {
    expect(await runtime().verifies(unverified(signed({ type: 1 })))).toBe(
      true,
    );
  });

  it('rejects other bytes that read as the text that was signed', async () => {
    const delivery = signed('\uFFFD');
    const bytes = Buffer.concat([
      Buffer.from('"'),
      Buffer.from([0xff]),
      Buffer.from('"'),
    ]);

    expect(await runtime().verifies(unverified(delivery))).toBe(true);
    expect(bytes.toString('utf8')).toBe(delivery.raw.toString('utf8'));
    expect(
      await runtime().verifies(unverified({ ...delivery, raw: bytes })),
    ).toBe(false);
  });

  it('rejects one signed by another key', async () => {
    const other = generateKeyPairSync('ed25519').privateKey;
    const message = Buffer.concat([Buffer.from('170'), raw({ type: 1 })]);

    expect(
      await runtime().verifies(
        unverified({
          headers: {
            'x-signature-ed25519': sign(null, message, other).toString('hex'),
            'x-signature-timestamp': '170',
          },
          body: { type: 1 },
          raw: raw({ type: 1 }),
        }),
      ),
    ).toBe(false);
  });
});

describe('verifying an rsa-sha256 signature', () => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
  });
  const pem = publicKey.export({ type: 'spki', format: 'pem' });

  const RSA = `
integration: x
webhook:
  verify:
    asymmetric:
      algorithm: rsa-sha256
      encoding: base64
      header: x-signature
      key: |
${pem
  .trimEnd()
  .split('\n')
  .map((line) => `        ${line}`)
  .join('\n')}
${EVENT}`;

  const runtime = () => runtimeOf(compiled(RSA));

  it('takes one the service really signed over the raw body', async () => {
    const body = { hello: 'world' };
    const signature = sign('sha256', raw(body), privateKey).toString('base64');

    expect(
      await runtime().verifies(
        unverified({
          headers: { 'x-signature': signature },
          body,
          raw: raw(body),
        }),
      ),
    ).toBe(true);
  });
});

describe('verifying a JWT against a JWKS', () => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
  });

  const jwks: JwksResolver = {
    keys: async () => new Map<string, KeyObject>([['k1', publicKey]]),
  };

  const JWT = `
integration: x
webhook:
  verify:
    jwt:
      jwks: https://issuer.example/jwks.json
      audience: my-app
      issuer: https://issuer.example
      header: authorization
${EVENT}`;

  const runtime = () => runtimeOf(compiled(JWT), jwks);

  const b64 = (value: unknown) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');

  const signedToken = (written: string) => {
    const head = b64({ alg: 'RS256', kid: 'k1', typ: 'JWT' });
    const claims = Buffer.from(written).toString('base64url');
    const signature = sign(
      'RSA-SHA256',
      Buffer.from(`${head}.${claims}`),
      privateKey,
    ).toString('base64url');

    return `${head}.${claims}.${signature}`;
  };

  const token = (payload: Record<string, unknown>) =>
    signedToken(JSON.stringify(payload));

  const delivered = (payload: Record<string, unknown>) => ({
    headers: { authorization: `Bearer ${token(payload)}` },
    body: {},
    raw: Buffer.from('{}'),
  });

  const claims = {
    aud: 'my-app',
    iss: 'https://issuer.example',
    exp: NOW + 60,
  };

  it('takes a well-signed, unexpired token with the right audience', async () => {
    expect(await runtime().verifies(unverified(delivered(claims)))).toBe(true);
  });

  const TEN_YEARS = 10 * 366 * 24 * 60 * 60;

  it.each([
    ['one that ended 29 seconds ago', { exp: NOW - 29 }],
    ['one that begins in 30 seconds', { nbf: NOW + 30 }],
    ['one that ends in ten years', { exp: NOW + TEN_YEARS }],
  ])('takes %s', async (_name, times) => {
    expect(
      await runtime().verifies(unverified(delivered({ ...claims, ...times }))),
    ).toBe(true);
  });

  it.each([
    ['one that ended 30 seconds ago', { exp: NOW - 30 }, 'token-over'],
    ['one that begins in 31 seconds', { nbf: NOW + 31 }, 'token-not-begun'],
    ['one that begins at a text', { nbf: String(NOW) }, 'token-not-begun'],
    ['one that begins at null', { nbf: null }, 'token-not-begun'],
    ['one that ends at a text', { exp: String(NOW + 60) }, 'token-without-end'],
    ['one that ends at null', { exp: null }, 'token-without-end'],
    ['one that names no end', { exp: undefined }, 'token-without-end'],
    [
      'one that ends in milliseconds',
      { exp: (NOW + 60) * 1000 },
      'token-without-end',
    ],
    [
      'one that ends later than in ten years',
      { exp: NOW + TEN_YEARS + 1 },
      'token-without-end',
    ],
  ])('refuses %s, and says why', async (_name, times, reason) => {
    await expect(
      runtime().verifies(unverified(delivered({ ...claims, ...times }))),
    ).rejects.toMatchObject({ reason });
    await expect(
      runtime().verifies(
        unverified(delivered({ ...claims, ...times, aud: 'someone-else' })),
      ),
    ).resolves.toBe(false);
  });

  it('refuses one whose end is too large for a number', async () => {
    const written = JSON.stringify({ ...claims, exp: 1 }).replace(
      '"exp":1',
      '"exp":1e999',
    );

    await expect(
      runtime().verifies(
        unverified({
          headers: { authorization: `Bearer ${signedToken(written)}` },
          body: {},
          raw: Buffer.from('{}'),
        }),
      ),
    ).rejects.toThrow(DeliveryTokenOutOfTimeError);
  });

  it('rejects one for another audience', async () => {
    expect(
      await runtime().verifies(
        unverified(delivered({ ...claims, aud: 'someone-else' })),
      ),
    ).toBe(false);
  });

  it('rejects one from another issuer', async () => {
    expect(
      await runtime().verifies(
        unverified(delivered({ ...claims, iss: 'https://evil' })),
      ),
    ).toBe(false);
  });

  it('rejects a token tampered after signing', async () => {
    const good = token(claims);
    const tampered = `${good.slice(0, -4)}aaaa`;

    expect(
      await runtime().verifies(
        unverified({
          headers: { authorization: `Bearer ${tampered}` },
          body: {},
          raw: Buffer.from('{}'),
        }),
      ),
    ).toBe(false);
  });
});

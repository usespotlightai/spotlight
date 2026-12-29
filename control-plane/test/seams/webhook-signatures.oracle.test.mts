// Which deliveries Spotlight takes for one that the service really sent, for each way in which a service can sign.
//
//   signed with the secret, sent just now            // → taken
//   the same, with another word in the body          // → refused
//   the same, sent again after five minutes          // → refused
import {
  createHmac,
  createPublicKey,
  generateKeyPairSync,
  type KeyObject,
  sign,
} from 'node:crypto';

import { scopedTo } from '@identity/application/ports/workspace-outbound-scope.fake-spec';
import { DeliveryTokenOutOfTimeError } from '@integrations/application/errors/delivery-token-out-of-time.error';
import { DeliveryTooLargeError } from '@integrations/application/errors/delivery-too-large.error';
import { callingNothing } from '@integrations/application/ports/lookup-calls.fake-spec';
import type { UnverifiedDelivery } from '@integrations/application/ports/webhook-provider.port';
import {
  compileIntegration,
  type ReadableIntegration,
} from '@integrations/infrastructure/integrations/integration.compile';
import { WebhookRuntime } from '@integrations/infrastructure/integrations/webhook.runtime';
import type { HttpOutbound } from '@integrations/infrastructure/outbound/http-outbound';
import { unlimited } from '@integrations/infrastructure/outbound/outbound-limits.fake-spec';
import { credentialsFor } from '@integrations/integrations.secrets.fake-spec';
import { CelExpressionEngine } from '@platform/expressions/cel-expression.engine';
import { VerifyingSecret } from '@secrets/application/contracts/verifying-secret.contract';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

const NOW = 1_800_000_000;
const WITHIN = 300;

// How far the clock of a service that issues JWTs may be off.
const TOLERANCE = 30;

type OutOfTime = 'no end' | 'over' | 'not begun';

const SECRET = 'the-secret-of-the-service';
const ANOTHER = 'the-secret-of-somebody-else';

const BODY = '{"text":"hello","at":1800000000}';
const CHANGED = '{"text":"hullo","at":1800000000}';

const JWKS = 'https://keys.example.com/jwks';

const ED25519 = {
  ours: generateKeyPairSync('ed25519'),
  others: generateKeyPairSync('ed25519'),
};
const RSA = {
  ours: generateKeyPairSync('rsa', { modulusLength: 2048 }),
  second: generateKeyPairSync('rsa', { modulusLength: 2048 }),
  others: generateKeyPairSync('rsa', { modulusLength: 2048 }),
};

const pemOf = (key: KeyObject): string =>
  key.export({ type: 'spki', format: 'pem' });

const ED25519_HEX = ED25519.ours.publicKey
  .export({ type: 'spki', format: 'der' })
  .subarray(-32)
  .toString('hex');

const read = (expression: string): string => `\${{ ${expression} }}`;

const STAMPED = read('headers["x-time"] + "." + raw');
const FRESHNESS = { at: read('headers["x-time"]'), within: `${WITHIN}s` };

type Family =
  | 'bytes'
  | 'key over the bytes'
  | 'stamped'
  | 'token'
  | 'key'
  | 'jwt'
  | 'open jwt'
  | 'part of the text'
  | 'part of the key';

interface Way {
  readonly prefix?: string;
  readonly family: Family;
  readonly verify: Readonly<Record<string, unknown>>;
  // The header with the signature over the text, by the service or by somebody else.
  readonly signed: (text: string, by: 'ours' | 'others') => string;
}

const hmacWay = (
  algorithm: 'sha256' | 'sha1' | 'sha512',
  encoding: 'hex' | 'base64',
  prefix: string,
  isStamped: boolean,
): Way => ({
  family: isStamped ? 'stamped' : 'bytes',
  prefix,
  verify: {
    hmac: {
      algorithm,
      encoding,
      prefix,
      secret: 'secret.SIGNING',
      header: 'X-Signature',
      ...(isStamped ? { signed: STAMPED, freshness: FRESHNESS } : {}),
    },
  },
  signed: (text, by) =>
    prefix +
    createHmac(algorithm, by === 'ours' ? SECRET : ANOTHER)
      .update(text)
      .digest(encoding),
});

const ALGORITHMS = ['sha256', 'sha1', 'sha512'] as const;
const ENCODINGS = ['hex', 'base64'] as const;

const PARTED = '("a".matches(headers["x-part"]) ? "yes" : "no")';

// An expression in the definition that has an answer only with the right header.
const PARTED_WAYS: Readonly<Record<string, Way>> = {
  'sha256 over a text with a part that is read': {
    family: 'part of the text',
    verify: {
      hmac: {
        secret: 'secret.SIGNING',
        header: 'X-Signature',
        signed: read(`${PARTED} + raw`),
      },
    },
    signed: (text) => createHmac('sha256', SECRET).update(text).digest('hex'),
  },
  'ed25519 with a key with a part that is read': {
    family: 'part of the key',
    verify: {
      asymmetric: {
        algorithm: 'ed25519',
        key: `${ED25519_HEX}${read(PARTED)}`,
        header: 'X-Signature',
      },
    },
    signed: (text) =>
      sign(null, Buffer.from(text), ED25519.ours.privateKey).toString('hex'),
  },
};

const jwtWay = (family: 'jwt' | 'open jwt'): Way => ({
  family,
  verify: {
    jwt: {
      jwks: JWKS,
      ...(family === 'jwt'
        ? { audience: 'spotlight', issuer: 'https://service.example.com' }
        : {}),
    },
  },
  signed: () => '',
});

const WAYS: Readonly<Record<string, Way>> = {
  ...Object.fromEntries(
    ALGORITHMS.flatMap((algorithm) =>
      ENCODINGS.flatMap((encoding) =>
        ['', `${algorithm}=`].flatMap((prefix) =>
          [false, true].map((isStamped) => [
            `${algorithm} in ${encoding} after "${prefix}"${isStamped ? ', with the time' : ''}`,
            hmacWay(algorithm, encoding, prefix, isStamped),
          ]),
        ),
      ),
    ),
  ),
  'a token': {
    family: 'token',
    verify: { token: { secret: 'secret.SIGNING', header: 'X-Signature' } },
    signed: (_text, by) => (by === 'ours' ? SECRET : ANOTHER),
  },
  ...Object.fromEntries(
    ENCODINGS.flatMap((encoding): readonly [string, Way][] => [
      [
        `ed25519 in ${encoding}`,
        {
          family: 'key',
          verify: {
            asymmetric: {
              algorithm: 'ed25519',
              encoding,
              key: ED25519_HEX,
              header: 'X-Signature',
              signed: STAMPED,
              freshness: FRESHNESS,
            },
          },
          signed: (text, by) =>
            sign(null, Buffer.from(text), ED25519[by].privateKey).toString(
              encoding,
            ),
        },
      ],
      [
        `rsa-sha256 in ${encoding}`,
        {
          family: 'key',
          verify: {
            asymmetric: {
              algorithm: 'rsa-sha256',
              encoding,
              key: pemOf(RSA.ours.publicKey),
              header: 'X-Signature',
              signed: STAMPED,
              freshness: FRESHNESS,
            },
          },
          signed: (text, by) =>
            sign('sha256', Buffer.from(text), RSA[by].privateKey).toString(
              encoding,
            ),
        },
      ],
    ]),
  ),
  ...Object.fromEntries(
    ENCODINGS.map((encoding): readonly [string, Way] => [
      `ed25519 in ${encoding} over the bytes`,
      {
        family: 'key over the bytes',
        verify: {
          asymmetric: {
            algorithm: 'ed25519',
            encoding,
            key: ED25519_HEX,
            header: 'X-Signature',
          },
        },
        signed: (text, by) =>
          sign(null, Buffer.from(text), ED25519[by].privateKey).toString(
            encoding,
          ),
      },
    ]),
  ),
  'a JWT for us': jwtWay('jwt'),
  'a JWT for anybody': jwtWay('open jwt'),
  ...PARTED_WAYS,
};

interface Sent {
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  readonly raw: string | Buffer | null;
}

interface Alteration {
  readonly of: readonly Family[];
  readonly sent: (way: Way) => Sent;
  readonly isTaken: boolean | ((family: Family, way: Way) => boolean);
  // The definition reads more than Spotlight reads.
  readonly isTooLarge?: true;
  // The workspace does not have the secret that the definition names.
  readonly isSecretGone?: true;
  // A JWT that is good but for its time. Spotlight says so.
  readonly outOfTime?: OutOfTime;
}

const HMAC: readonly Family[] = ['bytes', 'stamped'];
const WITH_TIME: readonly Family[] = ['stamped', 'key'];
const SIGNED: readonly Family[] = [
  ...HMAC,
  'token',
  'key',
  'key over the bytes',
];
const BY_JWT: readonly Family[] = ['jwt', 'open jwt'];

const signedAt = (
  way: Way,
  time: string,
  by: 'ours' | 'others' = 'ours',
  body = BODY,
): Sent => ({
  headers: {
    'x-time': time,
    'x-signature': way.signed(
      way.family === 'bytes' || way.family === 'key over the bytes'
        ? body
        : `${time}.${body}`,
      by,
    ),
  },
  raw: body,
});

const genuine = (way: Way): Sent => signedAt(way, String(NOW));

const signatureIn = (sent: Sent): string => String(sent.headers['x-signature']);

const withSignature = (
  sent: Sent,
  signature: string | string[] | undefined,
): Sent => ({
  ...sent,
  headers: { ...sent.headers, 'x-signature': signature },
});

const flipped = (text: string, at: number): string =>
  `${text.slice(0, at)}${text[at] === 'a' ? 'b' : 'a'}${text.slice(at + 1)}`;

const SIGNATURES: Readonly<Record<string, Alteration>> = {
  'as it was sent': { of: SIGNED, sent: genuine, isTaken: true },
  'signed by somebody else': {
    of: SIGNED,
    sent: (way) => signedAt(way, String(NOW), 'others'),
    isTaken: false,
  },
  'with another body': {
    of: SIGNED,
    sent: (way) => ({ ...genuine(way), raw: CHANGED }),
    // A token says who sends, and nothing about what.
    isTaken: (family) => family === 'token',
  },
  'with a character that stands for unreadable bytes': {
    of: SIGNED,
    sent: (way) => signedAt(way, String(NOW), 'ours', '{"a":"\uFFFD"}'),
    isTaken: true,
  },
  'with unreadable bytes for that character': {
    of: SIGNED,
    sent: (way) => ({
      ...signedAt(way, String(NOW), 'ours', '{"a":"\uFFFD"}'),
      raw: Buffer.from('{"a":"\xFF"}', 'latin1'),
    }),
    isTaken: (family) => family === 'token',
  },
  'without a signature': {
    of: SIGNED,
    sent: (way) => withSignature(genuine(way), undefined),
    isTaken: false,
  },
  'with an empty signature': {
    of: SIGNED,
    sent: (way) => withSignature(genuine(way), ''),
    isTaken: false,
  },
  'with another letter in the signature': {
    of: SIGNED,
    sent: (way) =>
      withSignature(genuine(way), flipped(signatureIn(genuine(way)), 12)),
    isTaken: false,
  },
  'without the prefix of the signature': {
    of: HMAC,
    sent: (way) =>
      withSignature(
        genuine(way),
        signatureIn(genuine(way)).slice(way.prefix?.length ?? 0),
      ),
    isTaken: (_family, { prefix }) => prefix === '',
  },
  'with half the signature': {
    of: SIGNED,
    sent: (way) => {
      const signature = signatureIn(genuine(way));

      return withSignature(
        genuine(way),
        signature.slice(0, Math.floor(signature.length / 2)),
      );
    },
    isTaken: false,
  },
  'with more after the signature': {
    of: [...HMAC, 'token'],
    sent: (way) => withSignature(genuine(way), `${signatureIn(genuine(way))}a`),
    isTaken: false,
  },
  'with the signature in a list': {
    of: SIGNED,
    sent: (way) =>
      withSignature(genuine(way), [signatureIn(genuine(way)), 'another']),
    isTaken: true,
  },
  'with the signature second in a list': {
    of: SIGNED,
    sent: (way) =>
      withSignature(genuine(way), ['another', signatureIn(genuine(way))]),
    isTaken: false,
  },
  'without its bytes': {
    of: SIGNED,
    sent: (way) => ({ ...genuine(way), raw: null }),
    isTaken: false,
  },
  'while the secret is gone': {
    of: [...HMAC, 'token'],
    sent: genuine,
    isTaken: false,
    isSecretGone: true,
  },
  'as late as it may be': {
    of: WITH_TIME,
    sent: (way) => signedAt(way, String(NOW - WITHIN)),
    isTaken: true,
  },
  'a second too late': {
    of: WITH_TIME,
    sent: (way) => signedAt(way, String(NOW - WITHIN - 1)),
    isTaken: false,
  },
  'as early as it may be': {
    of: WITH_TIME,
    sent: (way) => signedAt(way, String(NOW + WITHIN)),
    isTaken: true,
  },
  'a second too early': {
    of: WITH_TIME,
    sent: (way) => signedAt(way, String(NOW + WITHIN + 1)),
    isTaken: false,
  },
  'an old one with the time of now': {
    of: WITH_TIME,
    sent: (way) => {
      const old = signedAt(way, String(NOW - WITHIN - 1));

      return { ...old, headers: { ...old.headers, 'x-time': String(NOW) } };
    },
    isTaken: false,
  },
  'without its time': {
    of: WITH_TIME,
    sent: (way) => {
      const { headers, raw } = genuine(way);

      return { headers: { ...headers, 'x-time': undefined }, raw };
    },
    isTaken: false,
  },
  'with words for its time': {
    of: WITH_TIME,
    sent: (way) => signedAt(way, 'now'),
    isTaken: false,
  },
};

const encoded = (part: unknown): string =>
  Buffer.from(JSON.stringify(part)).toString('base64url');

const CLAIMS = {
  iss: 'https://service.example.com',
  aud: 'spotlight',
  exp: NOW + 60,
};

const jwtOf = (
  claims: Readonly<Record<string, unknown>> = {},
  header: Readonly<Record<string, unknown>> = {},
  key: KeyObject = RSA.ours.privateKey,
): string => {
  const signed = `${encoded({ alg: 'RS256', kid: 'one', ...header })}.${encoded({ ...CLAIMS, ...claims })}`;

  return `${signed}.${sign('sha256', Buffer.from(signed), key).toString('base64url')}`;
};

const jwtAlteration = (
  token: string | undefined,
  isTaken: Alteration['isTaken'],
): Alteration => ({
  of: BY_JWT,
  sent: () => ({ headers: { authorization: token }, raw: BODY }),
  isTaken,
});

const goodButFor = (
  answer: OutOfTime,
  claims: Readonly<Record<string, unknown>>,
): Alteration => ({
  ...jwtAlteration(`Bearer ${jwtOf(claims)}`, false),
  outOfTime: answer,
});

const onlyForAnybody = (family: Family): boolean => family === 'open jwt';

const GOOD = jwtOf();
const [HEAD, CLAIMED, SIGNATURE] = GOOD.split('.');

// Longer than a pattern may be.
const TOO_LONG = 'a'.repeat(4_001);

const parted = (
  part: string | undefined,
  text: string,
  more: Partial<Alteration> = {},
): Alteration => ({
  of: ['part of the text', 'part of the key'],
  sent: (way) => ({
    headers: { 'x-part': part, 'x-signature': way.signed(text, 'ours') },
    raw: BODY,
  }),
  isTaken: false,
  ...more,
});

const PARTS: Readonly<Record<string, Alteration>> = {
  'with a text that has all its parts': parted('a', `yes${BODY}`, {
    of: ['part of the text'],
    isTaken: true,
  }),
  'without a part of the text, signed as nothing': parted(undefined, '', {
    of: ['part of the text'],
  }),
  'without a part of the text, signed without it': parted(undefined, BODY, {
    of: ['part of the text'],
  }),
  'with a part that is too long to read, signed as nothing': parted(
    TOO_LONG,
    '',
    { isTooLarge: true },
  ),
  'with a part that is too long to read, signed without it': parted(
    TOO_LONG,
    BODY,
    { isTooLarge: true },
  ),
};

const JWTS: Readonly<Record<string, Alteration>> = {
  'as it was issued': jwtAlteration(`Bearer ${GOOD}`, true),
  // It says nothing about the body.
  'with another body': {
    of: BY_JWT,
    sent: () => ({
      headers: { authorization: `Bearer ${GOOD}` },
      raw: CHANGED,
    }),
    isTaken: true,
  },
  'in small letters, as bearer': jwtAlteration(`bearer ${GOOD}`, true),
  'alone in its header': jwtAlteration(GOOD, true),
  'in no header': jwtAlteration(undefined, false),
  'in an empty header': jwtAlteration('', false),
  'signed by somebody else': jwtAlteration(
    `Bearer ${jwtOf({}, {}, RSA.others.privateKey)}`,
    false,
  ),
  'by the second key': jwtAlteration(
    `Bearer ${jwtOf({}, { kid: 'two' }, RSA.second.privateKey)}`,
    true,
  ),
  'by the second key in the name of the first': jwtAlteration(
    `Bearer ${jwtOf({}, {}, RSA.second.privateKey)}`,
    false,
  ),
  'by a key that nobody published': jwtAlteration(
    `Bearer ${jwtOf({}, { kid: 'three' })}`,
    false,
  ),
  'by the first key, unnamed': jwtAlteration(
    `Bearer ${jwtOf({}, { kid: undefined })}`,
    true,
  ),
  'signed by nobody': jwtAlteration(
    `Bearer ${encoded({ alg: 'none', kid: 'one' })}.${CLAIMED}.${SIGNATURE}`,
    false,
  ),
  'signed well, but in the name of no algorithm': jwtAlteration(
    `Bearer ${jwtOf({}, { alg: 'none' })}`,
    false,
  ),
  'signed well, but in the name of another algorithm': jwtAlteration(
    `Bearer ${jwtOf({}, { alg: 'RS512' })}`,
    false,
  ),
  'with an empty signature': jwtAlteration(`Bearer ${HEAD}.${CLAIMED}.`, false),
  'with other claims': jwtAlteration(
    `Bearer ${HEAD}.${encoded({ ...CLAIMS, exp: NOW + 61 })}.${SIGNATURE}`,
    false,
  ),
  'signed with the public key as a secret': jwtAlteration(
    (() => {
      const signed = `${encoded({ alg: 'HS256', kid: 'one' })}.${CLAIMED}`;
      const by = createHmac('sha256', pemOf(RSA.ours.publicKey));

      return `Bearer ${signed}.${by.update(signed).digest('base64url')}`;
    })(),
    false,
  ),
  'that is no JSON': jwtAlteration('Bearer a.b.c', false),
  'that is no JWT': jwtAlteration('Bearer hello', false),
  'in its last second': jwtAlteration(
    `Bearer ${jwtOf({ exp: NOW - TOLERANCE + 1 })}`,
    true,
  ),
  'when its time is over': goodButFor('over', { exp: NOW - TOLERANCE }),
  'whose end is a text': goodButFor('no end', { exp: String(NOW + 60) }),
  'whose end is null': goodButFor('no end', { exp: null }),
  'that names no end': goodButFor('no end', { exp: undefined }),
  'whose end is in milliseconds': goodButFor('no end', {
    exp: (NOW + 60) * 1000,
  }),
  'in its first second': jwtAlteration(
    `Bearer ${jwtOf({ nbf: NOW + TOLERANCE })}`,
    true,
  ),
  'before its time': goodButFor('not begun', { nbf: NOW + TOLERANCE + 1 }),
  'whose beginning is a text': goodButFor('not begun', {
    nbf: String(NOW - 60),
  }),
  'whose beginning is null': goodButFor('not begun', { nbf: null }),
  'for others too': jwtAlteration(
    `Bearer ${jwtOf({ aud: ['others', 'spotlight'] })}`,
    true,
  ),
  'for others': jwtAlteration(
    `Bearer ${jwtOf({ aud: 'others' })}`,
    onlyForAnybody,
  ),
  'for a name that holds ours': jwtAlteration(
    `Bearer ${jwtOf({ aud: 'spotlight-staging' })}`,
    onlyForAnybody,
  ),
  'for nobody': jwtAlteration(
    `Bearer ${jwtOf({ aud: undefined })}`,
    onlyForAnybody,
  ),
  'by another issuer': jwtAlteration(
    `Bearer ${jwtOf({ iss: 'https://others.example.com' })}`,
    onlyForAnybody,
  ),
  'by no issuer': jwtAlteration(
    `Bearer ${jwtOf({ iss: undefined })}`,
    onlyForAnybody,
  ),
};

const ALTERATIONS: Readonly<Record<string, Alteration>> = {
  ...SIGNATURES,
  ...PARTS,
  ...Object.fromEntries(
    Object.entries(JWTS).map(([name, each]) => [`a JWT ${name}`, each]),
  ),
};

interface History {
  readonly way: string;
  readonly altered: string;
}

const HISTORIES: readonly History[] = Object.entries(WAYS).flatMap(
  ([way, { family }]) =>
    Object.entries(ALTERATIONS)
      .filter(([, each]) => each.of.includes(family))
      .map(([altered]) => ({ way, altered })),
);

const expressions = new CelExpressionEngine();

const readableOf = (way: string): ReadableIntegration => {
  const compiled = compileIntegration(
    {
      integration: 'desk',
      name: 'Desk',
      webhook: {
        verify: WAYS[way].verify,
        events: [
          {
            when: read('true'),
            raise: {
              happening: 'desk.thing',
              label: 'A thing',
              summary: 'A thing happened.',
              marks: [{ kind: 'desk.thing', value: read('"one"') }],
            },
          },
        ],
      },
    },
    expressions,
  );

  if (!compiled.ok) {
    throw new Error(compiled.problems.map((each) => each.reason).join(', '));
  }

  return compiled.readable;
};

const READABLE = new Map(
  Object.keys(WAYS).map((way) => [way, readableOf(way)]),
);

const deliveryOf = ({ headers, raw }: Sent): UnverifiedDelivery => ({
  headers,
  raw: raw === null ? null : Buffer.from(raw),
  hasMoreValuesThan: (most) => most < 3,
  read: (): unknown => (raw === null ? {} : JSON.parse(raw.toString())),
});

const runtimeOf = (
  readable: ReadableIntegration,
  isSecretGone: boolean,
): WebhookRuntime => {
  let scoped: string | null = null;

  return new WebhookRuntime(
    readable,
    WorkspaceId.of('ws_1'),
    {
      named: async (name) => {
        if (isSecretGone || name.value !== 'SIGNING') {
          throw new Error(`Secret ${name.value} not found. Create it first.`);
        }

        return VerifyingSecret.of(SECRET);
      },
    },
    { now: () => new Date(NOW * 1000), sleep: async () => {} },
    {
      keys: async (url) => {
        if (url !== JWKS || scoped !== 'ws_1') {
          throw new Error(`the keys of ${url} for ${scoped ?? 'nobody'}`);
        }

        return new Map([
          ['one', createPublicKey(pemOf(RSA.ours.publicKey))],
          ['two', createPublicKey(pemOf(RSA.second.publicKey))],
        ]);
      },
    },
    partial<HttpOutbound>({}),
    credentialsFor(),
    unlimited,
    {
      within: async (workspaceId, work) => {
        scoped = workspaceId.value;

        try {
          return await scopedTo().within(workspaceId, work);
        } finally {
          scoped = null;
        }
      },
      withinFresh: async () => {
        throw new Error('nobody reads the hosts afresh here');
      },
    },
    async () => {
      throw new Error('nobody connects before the signature is checked');
    },
    () => callingNothing,
  );
};

type Answer = 'taken' | 'refused' | 'no secret' | 'too large' | OutOfTime;

const SAID = {
  'token-without-end': 'no end',
  'token-over': 'over',
  'token-not-begun': 'not begun',
} as const satisfies Record<string, OutOfTime>;

oracleProperty({
  id: 'webhook-signatures',
  law: {
    statement:
      'A delivery is taken for the service only with the signature that the definition asks for: with the secret or the key of the service, whole, and in the header that is named. An HMAC and a signature with a key are over exactly what came, and nothing is taken where a part of the signed text or of the key has no answer. A token and a JWT say who sends, and nothing about the body. Where the definition has a time, it is signed too and is at most as far from now as the definition says. A JWT is signed with RS256 by a published key, has begun and is not over, give or take 30 seconds, and is for the audience and from the issuer that the definition names, if it names them. Its exp is a number of seconds, and at most ten years from now. One that is good but for its time is refused, and the reason says whether it is over, has not begun or names no such end. Where the workspace does not have the secret, checking fails and nothing is taken, and no error holds a secret.',
    authority:
      "webhook.runtime.crypto.spec.ts and webhook.runtime.slack.spec.ts: 'rejects one signed by another key', 'refuses %s, and says why', 'rejects one for another audience', 'rejects one from another issuer', 'rejects a token tampered after signing', 'rejects a replay outside the freshness window', 'takes one still inside it' and 'fails one where the workspace has no such secret'. webhook.runtime.ts: 'Without an answer nothing was signed'. RFC 7519 for a JWT: exp is the time on or after which it is not taken.",
    limits:
      'One delivery at a time, with one thing altered. A JWT that somebody has read can be sent again with any body until its exp. Its iat is not read, so one that says it was issued in the future is taken. An end that is years away is taken as the service wrote it. That only the first of several headers of one name counts and that a JWT without a kid is checked with the first key is the code’s own. The same delivery again within its time is taken here: that it is read once is for its id. Left out: a definition whose signed text leaves out the time or the body, or whose key comes with the delivery. None is saved any more where Spotlight can tell that from the expression, and one that is stored keeps working with a warning (verification-gaps.spec.ts); more after an ed25519 or RSA signature, which the decoding drops; expressions that are too slow or read too much (webhook.runtime.limits.spec.ts); how the keys are fetched and kept (jwks.ts); the webhooks of GitHub, which have their own provider.',
  },
  owns: [
    'src/contexts/integrations/infrastructure/integrations/webhook.runtime.ts#WebhookRuntime.verifies',
  ],
  histories: [...HISTORIES],
  label: ({ way, altered }) => `${way}: ${altered}`,
  resolve: (history: History) => history,
  model: ({ way, altered }): Answer => {
    const { isTaken, isSecretGone, isTooLarge, outOfTime } =
      ALTERATIONS[altered];

    if (outOfTime) {
      return outOfTime;
    }

    if (isTooLarge) {
      return 'too large';
    }

    if (isSecretGone) {
      return 'no secret';
    }

    return (
      typeof isTaken === 'boolean'
        ? isTaken
        : isTaken(WAYS[way].family, WAYS[way])
    )
      ? 'taken'
      : 'refused';
  },
  driver: noting(async ({ way, altered }, observe) => {
    const { sent, isSecretGone } = ALTERATIONS[altered];
    const readable = READABLE.get(way);

    if (!readable) {
      throw new Error(`no definition for ${way}`);
    }

    const runtime = runtimeOf(readable, isSecretGone ?? false);
    let answer: Answer;
    let error = '';

    try {
      answer = (await runtime.verifies(deliveryOf(sent(WAYS[way]))))
        ? 'taken'
        : 'refused';
    } catch (thrown) {
      error = `${String(thrown)} ${JSON.stringify(thrown)}`;

      if (thrown instanceof DeliveryTooLargeError) {
        answer = 'too large';
      } else if (thrown instanceof DeliveryTokenOutOfTimeError) {
        answer = SAID[thrown.reason];
      } else if (error.includes('Secret SIGNING not found')) {
        answer = 'no secret';
      } else {
        throw thrown;
      }
    }

    observe('delivery', answer);
    observe('error holds a secret', error.includes(SECRET));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'delivery',
      'only what the service signed is taken',
      seen(observations, 'delivery'),
      expected,
    ) ??
    differs(
      'error holds a secret',
      'no error holds a secret',
      seen(observations, 'error holds a secret'),
      false,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'a good one is refused',
      law: 'only what the service signed is taken',
      history: { enumerated: 0 },
      corrupt: saying('delivery', 'refused'),
    },
    {
      name: 'an error holds a secret',
      law: 'no error holds a secret',
      history: { enumerated: 0 },
      corrupt: saying('error holds a secret', true),
    },
  ],
});

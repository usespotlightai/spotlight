import { compileIntegration } from '@integrations/infrastructure/integrations/integration.compile';
import { CelExpressionEngine } from '@platform/expressions/cel-expression.engine';
import { dottedOf } from '@shared-kernel/domain/value-objects/field-path.fake-spec';
import { describe, expect, it } from 'vitest';

const expressions = new CelExpressionEngine();

const read = (expression: string): string => `\${{ ${expression} }}`;

const gapsOf = (verify: Readonly<Record<string, unknown>>) => {
  const compiled = compileIntegration(
    {
      integration: 'x',
      webhook: {
        verify,
        events: [
          {
            when: read('true'),
            raise: {
              happening: 'x.thing',
              label: 'A',
              summary: 'A.',
              branch: read('body.branch'),
            },
          },
        ],
      },
    },
    expressions,
  );

  if (!compiled.ok) {
    throw new Error(compiled.problems.map((each) => each.reason).join());
  }

  expect(compiled.warnings.map((each) => each.reason)).toEqual(
    compiled.refusedOnSaving.map(
      (each) =>
        `${each.reason}. It keeps working, but it cannot be saved again like this`,
    ),
  );

  return compiled.refusedOnSaving.map((each) => dottedOf(each.field));
};

const hmac = (signed?: string, at?: string) => ({
  hmac: {
    secret: 'secret.SIGNING',
    header: 'x-signature',
    ...(signed === undefined ? {} : { signed: read(signed) }),
    ...(at === undefined
      ? {}
      : { freshness: { at: read(at), within: '300s' } }),
  },
});

const keyed = (key: string) => ({
  asymmetric: { algorithm: 'ed25519', key, header: 'x-signature' },
});

const TIME = 'headers["x-time"]';
const AT = 'webhook.verify.hmac.freshness.at';
const SIGNED = 'webhook.verify.hmac.signed';

describe('verificationGaps', () => {
  it.each([
    ['a time that nobody signed', hmac(undefined, TIME), [AT]],
    ['a time that is not in the signed text', hmac('raw', TIME), [AT]],
    [
      'another header in the signed text',
      hmac('headers["x-id"] + raw', TIME),
      [AT],
    ],
    [
      'a time from two headers of which one is signed',
      hmac(`${TIME} + raw`, `${TIME} + headers["x-day"]`),
      [AT],
    ],
    [
      'a time in a header with a dot, beside a signed text with //',
      hmac('"https://" + raw', 'headers.host'),
      [AT],
    ],
    ['a signed text without the body', hmac(TIME, TIME), [SIGNED]],
    [
      'a body that is only named in a text',
      hmac('"raw" + headers["x-id"]'),
      [SIGNED],
    ],
    [
      'a key from the delivery',
      keyed(read('headers["x-key"]')),
      ['webhook.verify.asymmetric.key'],
    ],
    [
      'a part of a key from the delivery',
      keyed(`302a${read('body.key')}`),
      ['webhook.verify.asymmetric.key'],
    ],
  ])('refuses %s', (_name, verify, fields) => {
    expect(gapsOf(verify)).toEqual(fields);
  });

  it.each([
    ['no signed text', hmac()],
    ['a signed time', hmac(`${TIME} + "." + raw`, TIME)],
    ['a signed header with a dot', hmac('headers.host + raw', 'headers.host')],
    ['a comment', hmac('headers["x-id"] // + raw', TIME)],
    ['another spelling', hmac("headers['X-Time'] + raw", TIME)],
    ['a time in the body', hmac(undefined, 'string(body.time)')],
    ['all headers', hmac('headers.map(name, name).join(",") + raw', TIME)],
    ['a part of the body', hmac('string(body.id)')],
    [
      'a time in the header of the signature',
      hmac(
        'headers["x-signature"].split(",")[0] + "." + raw',
        'headers["x-signature"].split(",")[0]',
      ),
    ],
    ['a text that is hard to follow', hmac('"\\"" + headers["x-id"]', TIME)],
    ['a key that is written out', keyed('ab'.repeat(32))],
  ])('takes %s', (_name, verify) => {
    expect(gapsOf(verify)).toEqual([]);
  });
});

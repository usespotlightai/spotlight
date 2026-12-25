import { createHmac } from 'node:crypto';

import { unscoped } from '@identity/application/ports/workspace-outbound-scope.fake-spec';
import { DeliveryTooLargeError } from '@integrations/application/errors/delivery-too-large.error';
import { DeliveryUnreadableError } from '@integrations/application/errors/delivery-unreadable.error';
import { callingNothing } from '@integrations/application/ports/lookup-calls.fake-spec';
import { unverified } from '@integrations/application/ports/webhook-provider.fake-spec';
import { compileIntegration } from '@integrations/infrastructure/integrations/integration.compile';
import { WebhookRuntime } from '@integrations/infrastructure/integrations/webhook.runtime';
import type { HttpOutbound } from '@integrations/infrastructure/outbound/http-outbound';
import { unlimited } from '@integrations/infrastructure/outbound/outbound-limits.fake-spec';
import {
  credentialsFor,
  signingFor,
} from '@integrations/integrations.secrets.fake-spec';
import { CelExpressionEngine } from '@platform/expressions/cel-expression.engine';
import {
  LINE_OF_WORDS,
  LONG_LINE,
} from '@platform/expressions/long-evaluation.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';
import { parse as parseYaml } from 'yaml';

vi.setConfig({ testTimeout: 30_000 });

const NOW = 1_700_000_000;

// Without a limit, one of these evaluations needs minutes.
const SOON_MS = 12_000;

const runtimeOf = (text: string) => {
  const read = compileIntegration(parseYaml(text), new CelExpressionEngine());

  if (!read.ok) {
    throw new Error(read.problems.map((each) => each.reason).join(', '));
  }

  return new WebhookRuntime(
    read.readable,
    WorkspaceId.of('ws_1'),
    signingFor({ X_SECRET: 'right' }),
    { now: () => new Date(NOW * 1000), sleep: async () => {} },
    { keys: async () => new Map() },
    partial<HttpOutbound>({}),
    credentialsFor(),
    unlimited,
    unscoped,
    async () => null,
    () => callingNothing,
  );
};

const msOf = async <T>(work: () => Promise<T>) => {
  const from = performance.now();
  const answer = await work();

  return { answer, ms: performance.now() - from };
};

const TOKEN = `
integration: x
webhook:
  verify:
    token:
      secret: secret.X_TOKEN
`;

const raising = (name: string, value: string) => `
      raise:
        happening: x.${name}
        label: A thing
        summary: A thing happened.
        marks:
          - kind: x.thing
            value: '\${{ ${value} }}'
`;

const received = (body: unknown) => ({ headers: {}, body, raw: null });

describe('reading a delivery with slow expressions', () => {
  it('stops them all together, and says where they are written', async () => {
    const runtime = runtimeOf(`${TOKEN}
  events:
    - when: '\${{ true }}'
${raising('quick', 'body.id')}
    - forEach: '\${{ body.items }}'
      when: '\${{ item.text.matches("${LINE_OF_WORDS}") }}'
${raising('slow', 'item.text')}`);
    const { answer, ms } = await msOf(() =>
      runtime.read(
        received({
          id: 'one',
          items: Array.from({ length: 512 }, (_, id) => ({
            id,
            text: LONG_LINE,
          })),
        }),
      ),
    );

    expect(ms).toBeLessThan(SOON_MS);
    expect(answer.unanswered).toContainEqual(
      expect.objectContaining({ location: 'webhook.events[1].when' }),
    );
    // Each event is read to its end before the time is used up by those after it.
    expect(answer.happenings.map((each) => each.happening)).toEqual([
      'x.quick',
    ]);
  });

  it('leaves out what it cannot tell from its own doing in time', async () => {
    const runtime = runtimeOf(`${TOKEN}
  ignoreWhen: '\${{ body.text.matches("${LINE_OF_WORDS}") }}'
  events:
    - when: '\${{ true }}'
${raising('quick', 'body.id')}`);
    const { happenings, unanswered } = await runtime.read(
      received({ id: 'one', text: LONG_LINE }),
    );

    expect(happenings).toEqual([]);
    expect(unanswered).toHaveLength(1);
  });

  it('raises what is quick beside one that is stopped', async () => {
    const runtime = runtimeOf(`${TOKEN}
  events:
    - when: '\${{ body.text.matches("${LINE_OF_WORDS}") }}'
${raising('slow', 'body.id')}
    - when: '\${{ true }}'
${raising('quick', 'body.id')}`);
    const { happenings, unanswered } = await runtime.read(
      received({ id: 'one', text: LONG_LINE }),
    );

    expect(happenings).toHaveLength(1);
    expect(unanswered).toHaveLength(1);
  });

  it('leaves another delivery all of its time', async () => {
    const text = `${TOKEN}
  events:
    - forEach: '\${{ body.items }}'
      when: '\${{ item.text.matches("${LINE_OF_WORDS}") }}'
${raising('read', 'item.text')}`;
    const items = (value: string) =>
      received({
        items: Array.from({ length: 100 }, (_, id) => ({ id, text: value })),
      });

    // Each delivery has a runtime of its own.
    const slow = await runtimeOf(text).read(items(LONG_LINE));
    const other = await runtimeOf(text).read(items('aaa'));

    expect(slow.happenings).toEqual([]);
    expect(other.happenings).toHaveLength(100);
    expect(other.unanswered).toEqual([]);
  });

  it('names no expression where all of them are quick', async () => {
    const runtime = runtimeOf(`${TOKEN}
  events:
    - forEach: '\${{ body.items }}'
      when: '\${{ item.id >= 0 }}'
${raising('quick', 'string(item.id)')}`);
    const { happenings, unanswered } = await runtime.read(
      received({ items: Array.from({ length: 512 }, (_, id) => ({ id })) }),
    );

    expect(happenings).toHaveLength(512);
    expect(unanswered).toEqual([]);
  });
});

describe('reading a delivery with much in it', () => {
  it('lets the thread do its other work between the events', async () => {
    const events = Array.from(
      { length: 25 },
      (_, at) => `    - forEach: '\${{ body.items }}'
      when: '\${{ item.text.contains("b") }}'
${raising(`event-${at}`, 'item.text')}`,
    ).join('');
    let turns = 0;
    const turning = setInterval(() => {
      turns += 1;
    }, 5);

    try {
      const { ms } = await msOf(() =>
        runtimeOf(`${TOKEN}\n  events:\n${events}`).read(
          received({
            items: Array.from({ length: 512 }, (_, id) => ({ id, text: 'a' })),
          }),
        ),
      );

      expect(ms).toBeLessThan(15_000);
      expect(turns).toBeGreaterThan(10);
    } finally {
      clearInterval(turning);
    }
  });

  it('reads each item of lists that an expression puts together', async () => {
    const { happenings, unanswered } = await runtimeOf(`${TOKEN}
  events:
    - forEach: '\${{ body.items + body.items }}'
      when: '\${{ item == 1 }}'
${raising('one', 'string(item)')}`).read(
      received({ items: Array.from({ length: 512 }, (_, id) => id) }),
    );

    expect(happenings).toHaveLength(2);
    expect(unanswered).toEqual([]);
  });

  it('refuses more items than a delivery can hold values', async () => {
    const { happenings, unanswered } = await runtimeOf(`${TOKEN}
  events:
    - forEach: '\${{ ${Array.from({ length: 40 }, () => 'body.items').join(' + ')} }}'
      when: '\${{ true }}'
${raising('one', 'string(item)')}`).read(
      received({ items: Array.from({ length: 512 }, (_, id) => id) }),
    );

    expect(happenings).toEqual([]);
    expect(unanswered).toEqual([
      {
        location: 'webhook.events[0].forEach',
        reason: 'answers with 20480 items, and the most is 20000',
      },
    ]);
  });
});

describe('the readings of all events of a delivery together', () => {
  class Written {
    static times = 0;

    toJSON() {
      Written.times += 1;

      return 'written';
    }
  }

  it('writes nothing of a delivery, as it is read once', async () => {
    Written.times = 0;
    const { happenings } = await runtimeOf(`${TOKEN}
  events:
    - when: '\${{ true }}'
${raising('whole', 'body.id')}
    - forEach: '\${{ body.items }}'
      when: '\${{ true }}'
${raising('each', 'item.id')}`).read(
      received({ id: '1', items: [{ id: '2', at: new Written() }] }),
    );

    expect(happenings).toHaveLength(2);
    expect(Written.times).toBe(0);
  });

  it('reads no more than 100 events with the longest list have', async () => {
    const many = Array.from({ length: 39 }, () => 'body.items').join(' + ');
    const events = ['a', 'b', 'c']
      .map(
        (name) => `    - forEach: '\${{ ${many} }}'
      when: '\${{ item == 1 }}'
${raising(name, 'string(item)')}`,
      )
      .join('');
    const { happenings, unanswered } = await runtimeOf(
      `${TOKEN}\n  events:\n${events}`,
    ).read(received({ items: Array.from({ length: 512 }, (_, id) => id) }));

    expect(new Set(happenings.map((each) => each.happening))).toEqual(
      new Set(['x.a', 'x.b']),
    );
    expect(unanswered).toEqual([
      {
        location: 'webhook.events[2].forEach',
        reason: 'brings what is read to more than 51200 items',
      },
    ]);
  });

  it('raises the others where one was stopped after its condition', async () => {
    const { happenings, unanswered } = await runtimeOf(`${TOKEN}
  events:
    - when: '\${{ true }}'
${raising('slow', `body.text.matches("${LINE_OF_WORDS}") ? "a" : "b"`)}
    - when: '\${{ true }}'
${raising('quick', 'body.id')}`).read(received({ id: '1', text: LONG_LINE }));

    expect(happenings.map((each) => each.happening)).toEqual(['x.quick']);
    expect(unanswered).toHaveLength(1);
  });

  it('does not call a delivery by another name where its own took too long to read', () => {
    const runtime = runtimeOf(`${TOKEN}
  delivery: '\${{ body.text.matches("${LINE_OF_WORDS}") ? "a" : "b" }}'
  events:
    - when: '\${{ true }}'
${raising('quick', 'body.id')}`);

    expect(() => runtime.delivery(received({ text: LONG_LINE }))).toThrow(
      'webhook.delivery: took too long',
    );
    expect(runtime.delivery(received({ text: 'words' }))).toBe('a');
  });
});

describe('verifying a delivery with slow expressions', () => {
  const verifying = (more: string) =>
    runtimeOf(`
integration: x
webhook:
  verify:
    hmac:
      secret: secret.X_SECRET
      header: x-signature
${more}
  events:
    - when: '\${{ true }}'
${raising('quick', 'body.id')}`);

  const SLOW_TIME = `      freshness:
        at: '\${{ raw.matches("${LINE_OF_WORDS}") ? "${NOW}" : "${NOW}" }}'
        within: 300s
`;

  const signedWith = (text: string, by: string) => ({
    headers: {
      'x-signature': createHmac('sha256', by).update(text).digest('hex'),
    },
    body: {},
    raw: Buffer.from(text),
  });

  it('reads nothing of a delivery with a wrong signature where the signature needs nothing read', async () => {
    let read = false;
    const delivered = {
      ...signedWith(LONG_LINE, 'another'),
      get body() {
        read = true;

        return {};
      },
    };

    await expect(
      verifying(SLOW_TIME).verifies(unverified(delivered)),
    ).resolves.toBe(false);
    expect(read).toBe(false);
  });

  it('refuses one signed over an empty text where the signed text has no answer', async () => {
    const forged = {
      ...signedWith('', 'right'),
      raw: Buffer.from(LONG_LINE),
    };

    for (const signed of [
      `raw.matches("${LINE_OF_WORDS}") ? raw : raw`,
      'body.missing.deeper',
      'raw == "" ? "" : ""',
    ]) {
      await expect(
        verifying(`      signed: '\${{ ${signed} }}'\n`).verifies(
          unverified(forged),
        ),
      ).resolves.toBe(false);
    }
  });

  it('refuses one whose signed text takes too long to read', async () => {
    const { answer, ms } = await msOf(() =>
      verifying(
        `      signed: '\${{ raw.matches("${LINE_OF_WORDS}") ? raw : raw }}'\n`,
      ).verifies(unverified(signedWith(LONG_LINE, 'another'))),
    );

    expect(answer).toBe(false);
    expect(ms).toBeLessThan(SOON_MS);
  });

  it('verifies the bytes of a body that cannot be read', async () => {
    const unreadable = (by: string) => ({
      ...unverified(signedWith('{not json', by)),
      read: () => {
        throw new DeliveryUnreadableError('No JSON');
      },
    });

    for (const [by, signed, verified] of [
      ['right', 'raw', true],
      ['another', 'raw', false],
      ['right', 'body.id + raw', false],
    ] as const) {
      expect(
        await verifying(`      signed: '\${{ ${signed} }}'\n`).verifies(
          unreadable(by),
        ),
      ).toBe(verified);
    }
  });

  it('takes no body for unreadable that could not be read for another reason', async () => {
    await expect(
      verifying(`      signed: '\${{ raw }}'\n`).verifies({
        ...unverified(signedWith('{}', 'right')),
        read: () => {
          throw new Error('Out of order');
        },
      }),
    ).rejects.toThrow('Out of order');
  });

  it('counts the values of a body before it reads the key of the signature from it', async () => {
    const read = vi.fn(() => ({}));

    await expect(
      runtimeOf(`
integration: x
webhook:
  verify:
    asymmetric:
      algorithm: ed25519
      key: '\${{ body.key }}'
      header: x-signature
  events:
    - when: '\${{ true }}'
${raising('quick', 'body.id')}`).verifies({
        ...unverified(signedWith('text', 'right')),
        hasMoreValuesThan: () => true,
        read,
      }),
    ).rejects.toThrow(DeliveryTooLargeError);
    expect(read).not.toHaveBeenCalled();
  });

  it('does not read a body with more values than an expression reads, and says that it is too large', async () => {
    const asked: number[] = [];
    const read = vi.fn(() => ({}));
    const delivery = {
      ...unverified(signedWith('text', 'right')),
      hasMoreValuesThan: (most: number) => {
        asked.push(most);

        return true;
      },
      read,
    };

    await expect(verifying(SLOW_TIME).verifies(delivery)).rejects.toThrow(
      new DeliveryTooLargeError(
        'body: has more than 20000 values, which is the most that can be read',
      ),
    );
    expect(asked).toEqual([20_000]);
    expect(read).not.toHaveBeenCalled();
  });

  it('says of one that is too large to read that it is, and not that its signature is wrong', async () => {
    const delivered = {
      ...signedWith('text', 'right'),
      body: { items: Array.from({ length: 600 }, () => 1) },
    };

    await expect(
      verifying(SLOW_TIME).verifies(unverified(delivered)),
    ).rejects.toThrow(
      new DeliveryTooLargeError(
        'the list body.items: has 600 items, and the most that can be read is 512',
      ),
    );
    await expect(
      verifying(
        `      signed: '\${{ raw.split(",").size() == 1 ? raw : raw }}'\n`,
      ).verifies(unverified(signedWith('a'.repeat(5_000_000), 'right'))),
    ).rejects.toThrow(DeliveryTooLargeError);
  });
});

describe('telling from the headers whether a delivery is signed', () => {
  it.each([
    ['token', 'secret: secret.X_TOKEN\n      header: x-token', 'x-token'],
    ['hmac', 'secret: secret.X_SECRET\n      header: x-sig', 'x-sig'],
    ['jwt', 'jwks: https://x.example/keys', 'authorization'],
    ['jwt', 'jwks: https://x.example/keys\n      header: x-jwt', 'x-jwt'],
  ])('looks where the %s is: %s', (kind, rule, header) => {
    const runtime = runtimeOf(`
integration: x
webhook:
  verify:
    ${kind}:
      ${rule}
  events:
    - when: '\${{ true }}'
${raising('quick', 'body.id')}`);

    expect(runtime.isSigned({ [header]: 'right or wrong' })).toBe(true);
    expect(runtime.isSigned({ [header]: '' })).toBe(false);
    expect(runtime.isSigned({ 'x-other': 'anything' })).toBe(false);
  });
});

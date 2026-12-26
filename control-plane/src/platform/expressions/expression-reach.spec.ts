import { type RunningScriptOptions, Script } from 'node:vm';

import { CelExpressionEngine } from '@platform/expressions/cel-expression.engine';
import { ANY_LINES } from '@platform/expressions/long-evaluation.fake-spec';
import { required } from '@platform/expressions/readings';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const engine = new CelExpressionEngine();

const read = (source: string, against: Record<string, unknown>) =>
  required(engine.compile(source, { location: 'when' }), against);

// Leaves a busy machine much room.
const SOON_MS = 1_500;

const a = (many: number) => 'a'.repeat(many);

const LONG_TEXT = a(400_000);

const WANTED = [a(100_000), a(100_000)].join('b');

const TOO_LARGE: [string, string, Record<string, unknown>, string][] = [
  [
    'a search for a long text in a long text',
    'text.contains(wanted)',
    { text: LONG_TEXT, wanted: WANTED },
    'searches 400,000 characters for 200,001',
  ],
  [
    'a search from the end',
    'text.lastIndexOf(wanted)',
    { text: LONG_TEXT, wanted: ['b', a(200_000)].join('') },
    'searches 400,000 characters for 200,001',
  ],
  [
    'a search for the first place',
    'text.indexOf(wanted, 1)',
    { text: LONG_TEXT, wanted: WANTED },
    'searches 400,000 characters for 200,001',
  ],
  [
    'a split at a long text',
    'size(text.split(wanted))',
    { text: LONG_TEXT, wanted: WANTED },
    'searches 400,000 characters for 200,001',
  ],
  [
    'a long JSON text',
    'parseJson(text)',
    { text: `[${'1,'.repeat(3_000_000)}1]` },
    'reads a JSON text of 6,000,003 characters',
  ],
  [
    'many bytes of JSON',
    'bytes(text).json()',
    { text: `[${'1,'.repeat(3_000_000)}1]` },
    'reads a JSON text of 6,000,003 characters',
  ],
  [
    'a pattern that is longer than anybody writes',
    'text.matches(wanted)',
    { text: 'a', wanted: a(4_001) },
    'has a pattern of 4,001 characters, and the most is 4,000',
  ],
  [
    'a split of a very long text',
    'size(text.split(","))',
    { text: a(5_000_000) },
    'reads a text of 5,000,000 characters, and the most is 4,194,304',
  ],
  [
    'a very long text in small letters',
    'text.lowerAscii() == "a"',
    { text: a(5_000_000) },
    'reads a text of 5,000,000 characters',
  ],
  [
    'a very long text in large letters',
    'text.upperAscii() == "a"',
    { text: a(5_000_000) },
    'reads a text of 5,000,000 characters',
  ],
  [
    'many bytes written as text',
    'bytes(text).hex()',
    { text: a(5_000_000) },
    'reads a text of 5,000,000 characters',
  ],
  [
    'a duration of many digits',
    'duration(text)',
    { text: `${'9'.repeat(100)}s` },
    'reads a duration of 101 characters, and the most is 100',
  ],
  [
    'a text put together of long ones',
    'size(text + text)',
    { text: a(40_000_000) },
    'puts together a text of 80,000,000 characters, and the most is 70,000,000',
  ],
  [
    'a list joined to a long text',
    'size(texts.join(text))',
    { texts: Array.from({ length: 101 }, () => 'a'), text: a(1_000_000) },
    'puts together a text of 100,000,101 characters',
  ],
  [
    'a JSON text with a long list',
    'parseJson(text).list.exists(x, x == 1)',
    { text: JSON.stringify({ list: Array.from({ length: 513 }, () => 1) }) },
    'reads a JSON text in which the list list: has 513 items, and the most that can be read is 512',
  ],
  [
    'an answer of many lists',
    'lists.map(x, lists)',
    {
      lists: Array.from({ length: 100 }, () =>
        Array.from({ length: 20 }, () => 1),
      ),
    },
    'answers with more than 100,000 values',
  ],
  [
    'an answer with much text',
    'texts.map(x, text)',
    { texts: Array.from({ length: 512 }, () => 1), text: a(1_000_000) },
    'answers with more than 70,000,000 characters',
  ],
];

// How long an expression may take is checked in limited-evaluation.spec.ts. Here only its sizes count, and a slow machine can need longer for the largest of them.
const MUCH_TIME_MS = 30_000;

const runInContext = Script.prototype.runInContext;

const withMuchTime = () => {
  vi.spyOn(Script.prototype, 'runInContext').mockImplementation(function (
    this: Script,
    context,
    options?: RunningScriptOptions,
  ): unknown {
    return runInContext.call(this, context, {
      ...options,
      timeout: MUCH_TIME_MS,
    });
  });
};

describe('an expression that reads or answers too much', () => {
  beforeEach(withMuchTime);

  it.each(TOO_LARGE)('refuses %s', (_, source, against, reason) => {
    const from = performance.now();

    expect(() => read(source, against)).toThrow(`when: ${reason}`);
    expect(performance.now() - from).toBeLessThan(SOON_MS);
  });

  it('refuses an answer whose values are written with many names', () => {
    const source = Array.from({ length: 26 }).reduce<string>(
      (within, _, at) =>
        `cel.bind(v${at}, [v${at + 1}, v${at + 1}], ${within})`,
      'v0',
    );

    expect(() => read(source, { v26: 1 })).toThrow(
      'answers with more than 100,000 values',
    );
  });

  it('says of a pattern that ran out of room that it did, and of a wrong one that it is wrong', () => {
    expect(() =>
      read(`text.matches('${ANY_LINES}done')`, { text: a(8_000_000) }),
    ).toThrow('has a pattern that ran out of room on 8,000,000 characters');
    expect(() => read("text.matches('(')", { text: 'a' })).toThrow(
      'Invalid regular expression',
    );
  });

  it('answers what an ordinary integration asks of a large delivery', () => {
    const text = a(4_000_000);

    expect(
      read("text.contains('a needle of thirty characters')", { text }),
    ).toBe(false);
    expect(read('text.split(",").size() == 1', { text })).toBe(true);
    expect(read('parseJson(text)', { text: '[1, 2]' })).toEqual([1, 2]);
    expect(
      read('text.matches(wanted)', { text: a(4_000), wanted: a(4_000) }),
    ).toBe(true);
    expect(read('duration(text) == duration("90s")', { text: '1m30s' })).toBe(
      true,
    );
    expect(read('[1] + [2]', {})).toHaveLength(2);
    expect(read('["a", "b"].join("-")', {})).toBe('a-b');
    expect(
      read("id + '.' + raw", { id: '1', raw: a(64_000_000) }),
    ).toHaveLength(64_000_002);
  });

  it('refuses in every part of an expression, as often as it is asked', () => {
    const expression = engine.compile(
      'size(items.filter(x, x == 1 && [text].exists(t, t.contains(wanted)))) > 0',
      { location: 'when' },
    );
    const large = {
      items: [1],
      text: LONG_TEXT,
      wanted: WANTED,
    };

    expect(() => required(expression, large)).toThrow('searches 400,000');
    expect(() => required(expression, large)).toThrow('searches 400,000');
    expect(required(expression, { ...large, wanted: 'a' })).toBe(true);
  });
});

import { Environment } from '@marcbachmann/cel-js';
import { celJson, celJsonText } from '@platform/expressions/cel-json';
import { ExpressionError } from '@platform/expressions/expression.errors';
import { canonicalJson } from '@shared-kernel/domain/canonical-json';
import { describe, expect, it } from 'vitest';

const cel = new Environment({ unlistedVariablesAreDyn: true });

const read = (source: string): unknown => cel.evaluate(source, {});

describe('celJson', () => {
  it('writes a CEL integer as a JSON number while it fits one, and as text past that', () => {
    expect(celJsonText({ n: read('size([1, 2])'), u: read('2u') })).toBe(
      '{"n":2,"u":2}',
    );
    expect(celJson(read('9223372036854775807'))).toBe('9223372036854775807');
    expect(celJson(read('18446744073709551615u'))).toBe('18446744073709551615');
  });

  it('writes bytes, timestamps, durations, types and doubles JSON cannot hold as text', () => {
    expect(
      celJson({
        bytes: read('b"hi"'),
        at: read('timestamp("2026-11-28T09:00:00Z")'),
        took: read('duration("90s")'),
        less: read('duration("-1.5s")'),
        type: read('type(1)'),
        nan: read('0.0 / 0.0'),
        far: read('-1.0 / 0.0'),
      }),
    ).toEqual({
      bytes: 'aGk=',
      at: '2026-11-28T09:00:00.000Z',
      took: '90s',
      less: '-1.5s',
      type: 'int',
      nan: 'NaN',
      far: '-Infinity',
    });
  });

  it('writes a map as an object with text keys', () => {
    expect(
      celJson(
        new Map<unknown, unknown>([
          [1n, [2n]],
          ['a', { b: 3n }],
        ]),
      ),
    ).toEqual({ 1: [2], a: { b: 3 } });
  });

  it('refuses a map whose keys JSON writes the same', () => {
    expect(() =>
      celJson(
        new Map<unknown, unknown>([
          [1n, 'int'],
          ['1', 'string'],
        ]),
      ),
    ).toThrow(
      new ExpressionError('a map', 'has more than one key written "1" in JSON'),
    );
    expect(() =>
      celJson({
        outer: new Map<unknown, unknown>([
          [true, 1],
          ['true', 2],
        ]),
      }),
    ).toThrow(ExpressionError);
    expect(celJson(read('{1: "one", 2: "two"}'))).toEqual({
      1: 'one',
      2: 'two',
    });
  });
});

describe('canonicalJson of CEL values', () => {
  it('writes every CEL value apart from plain values, the same each time', () => {
    const values = [
      read('size([1, 2])'),
      read('2u'),
      read('b"hi"'),
      read('timestamp("2026-11-28T09:00:00Z")'),
      read('duration("90s")'),
      read('type(1)'),
      read('0.0 / 0.0'),
      read('1.0 / 0.0'),
    ];
    const written = values.map(canonicalJson);

    expect(written).toEqual([
      '2n',
      'UnsignedInt("2")',
      'bytes("aGk=")',
      `timestamp(${Date.parse('2026-11-28T09:00:00Z')})`,
      'Duration("90s")',
      'Type("Type<int>")',
      'NaN',
      'Infinity',
    ]);
    expect(written).toEqual(values.map(canonicalJson));
    expect(
      new Set([...written, ...[2, '2', 'aGk=', null].map(canonicalJson)]).size,
    ).toBe(written.length + 4);
  });
});

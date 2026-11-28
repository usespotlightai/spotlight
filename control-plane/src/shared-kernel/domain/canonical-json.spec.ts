import { canonicalJson } from '@shared-kernel/domain/canonical-json';
import { describe, expect, it } from 'vitest';

describe('canonicalJson', () => {
  it('writes the fields of every object in order, however they were set', () => {
    expect(canonicalJson({ b: 1, a: { d: [{ f: 1, e: 2 }], c: 3 } })).toBe(
      canonicalJson({ a: { c: 3, d: [{ e: 2, f: 1 }] }, b: 1 }),
    );
    expect(canonicalJson({ b: 1, a: 2 })).toBe('{"a":2,"b":1}');
  });

  it('leaves out unset fields, keeps the order of a list and writes nothing as null', () => {
    expect(canonicalJson({ a: undefined, b: [2, 1] })).toBe('{"b":[2,1]}');
    expect(canonicalJson([undefined])).toBe('[null]');
    expect(canonicalJson(undefined)).toBe('null');
  });

  it('writes plain JSON as JSON does', () => {
    const plain = { list: [1, 'two', true, null, { nested: 2.5 }] };

    expect(canonicalJson(plain)).toBe(JSON.stringify(plain));
  });

  it('writes an integer CEL counted apart from the same number and text', () => {
    const written = canonicalJson({ n: 2n });

    expect(written).toBe('{"n":2n}');
    expect(written).not.toBe(canonicalJson({ n: 2 }));
    expect(written).not.toBe(canonicalJson({ n: '2' }));
    expect(canonicalJson(2n ** 70n)).toBe('1180591620717411303424n');
  });

  it('writes bytes, timestamps, maps and doubles JSON cannot hold apart from plain values', () => {
    const values = [
      new Uint8Array([104, 105]),
      new Date('2026-11-28T09:00:00Z'),
      new Map<unknown, unknown>([
        [2n, 'b'],
        ['a', 1n],
      ]),
      Number.NaN,
      Number.NEGATIVE_INFINITY,
    ];
    const written = values.map(canonicalJson);

    expect(written).toEqual([
      'bytes("aGk=")',
      `timestamp(${Date.parse('2026-11-28T09:00:00Z')})`,
      'map{"a":1n,2n:"b"}',
      'NaN',
      '-Infinity',
    ]);
    expect(canonicalJson(values[0])).not.toBe(canonicalJson('aGk='));
    expect(canonicalJson(Number.NaN)).not.toBe(canonicalJson(null));
  });

  it('writes another value by its class and its own text, or its fields', () => {
    class Seconds {
      constructor(private readonly count: number) {}

      toString(): string {
        return `${this.count}s`;
      }
    }
    class Pair {
      constructor(
        readonly b: number,
        readonly a: number,
      ) {}
    }

    expect(canonicalJson(new Seconds(90))).toBe('Seconds("90s")');
    expect(canonicalJson(new Pair(1, 2))).toBe('Pair{"a":2,"b":1}');
  });

  it('writes a value that turns itself into JSON as that JSON', () => {
    expect(canonicalJson({ at: { toJSON: () => ({ b: 1, a: 2 }) } })).toBe(
      '{"at":{"a":2,"b":1}}',
    );
  });
});

import { jsonbTextBytes } from '@platform/persistence/jsonb-text';
import { describe, expect, it } from 'vitest';

// Next to each value the text that Postgres writes of it. test/jsonb-text.e2e-spec.ts asks Postgres itself.
describe('the size of a jsonb as Postgres writes it', () => {
  it.each<[unknown, string]>([
    [1e308, `1${'0'.repeat(308)}`],
    [-1.5e300, `-15${'0'.repeat(299)}`],
    [1.25e-7, '0.000000125'],
    [5e-324, `0.${'0'.repeat(323)}5`],
    [[1, 2.5, true, false, null], '[1, 2.5, true, false, null]'],
    [{ a: { b: [] }, c: {} }, '{"a": {"b": []}, "c": {}}'],
    ['1e+308, "a": \\', '"1e+308, \\"a\\": \\\\"'],
    [{ '1e+308,': '\\"' }, '{"1e+308,": "\\\\\\""}'],
    ['é 🚀', '"é 🚀"'],
  ])('is right for %j', (value, written) => {
    expect(jsonbTextBytes(JSON.stringify(value))).toBe(
      Buffer.byteLength(written),
    );
  });
});

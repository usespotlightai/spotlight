import {
  areSanitized,
  sanitizedForCel,
  withReservedNames,
} from '@platform/expressions/cel-variables';
import { describe, expect, it } from 'vitest';

describe('areSanitized', () => {
  it('knows variables that are texts, numbers or sanitized', () => {
    expect(
      areSanitized({
        raw: 'text',
        count: 3,
        nothing: null,
        body: sanitizedForCel({ issue: { id: 1 } }),
      }),
    ).toBe(true);
  });

  it('knows one that nobody has sanitized', () => {
    expect(areSanitized({ body: sanitizedForCel({}), input: { id: 1 } })).toBe(
      false,
    );
  });
});

describe('sanitizedForCel', () => {
  const wide: Record<string, unknown> = {
    ...Object.fromEntries(
      Array.from({ length: 600 }, (_, at) => [`key${at}`, at]),
    ),
    last: true,
  };

  it('leaves nothing out of a wide object or map', () => {
    expect(sanitizedForCel({ in: wide })).toEqual({ in: wide });
    expect(sanitizedForCel(new Map(Object.entries(wide)))).toEqual(
      new Map(Object.entries(wide)),
    );
  });

  it('refuses an object with more keys than can be read, and does not cut it', () => {
    const wider = Object.fromEntries(
      Array.from({ length: 20_000 }, (_, at) => [`key${at}`, at]),
    );

    expect(() => sanitizedForCel(wider, 'event')).toThrow(
      'event: has more than 20000 values',
    );
  });

  it('names the list that is too long, and where it is', () => {
    expect(() =>
      sanitizedForCel(
        { pullRequest: { files: Array.from({ length: 513 }, () => 'a') } },
        'event',
      ),
    ).toThrow(
      'the list event.pullRequest.files: has 513 items, and the most that can be read is 512',
    );
  });

  it('drops a name that no expression can read, or refuses it for who decides by the names', () => {
    const value: unknown = JSON.parse('{"in":{"a":1,"__proto__":{"b":2}}}');

    expect(sanitizedForCel(value)).toEqual({ in: { a: 1 } });
    expect(() =>
      withReservedNames('refused', () => sanitizedForCel(value, 'event')),
    ).toThrow('event.in: has the name __proto__, which no expression can read');
    expect(sanitizedForCel(value)).toEqual({ in: { a: 1 } });
  });
});

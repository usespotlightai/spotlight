import {
  inTheFormOf,
  sameField,
} from '@replays/domain/services/field-comparison';
import { StationBlock } from '@replays/domain/value-objects/station-block.vo';
import { describe, expect, it } from 'vitest';

describe('sameField', () => {
  it('compares values whatever order their keys were written in', () => {
    expect(
      sameField({ a: 1, b: [{ c: 2, d: 3 }] }, { b: [{ d: 3, c: 2 }], a: 1 }),
    ).toBe(true);
    expect(sameField(['a', 'b'], ['b', 'a'])).toBe(false);
    expect(sameField(undefined, null)).toBe(true);
  });

  it('treats an empty list as unset only when requested', () => {
    expect(sameField([], undefined)).toBe(false);
    expect(sameField([], undefined, { emptyIsUnset: true })).toBe(true);
    expect(sameField(['gpu'], undefined, { emptyIsUnset: true })).toBe(false);
  });

  it('takes a letter with a separate accent for the same text, both ways, at any depth and in a key', () => {
    const joined = { 'caf\u00e9': [{ claims: ['Sch\u00f6n.'] }], cafz: 1 };
    const separate = { cafz: 1, 'cafe\u0301': [{ claims: ['Scho\u0308n.'] }] };

    expect(sameField('caf\u00e9', 'cafe\u0301')).toBe(true);
    expect(sameField('cafe\u0301', 'caf\u00e9')).toBe(true);
    expect(sameField(joined, separate)).toBe(true);
    expect(sameField(separate, joined)).toBe(true);
    expect(sameField('a\n\u0303', 'a\\\u00f1')).toBe(false);
  });

  it('keeps apart what is only alike: another accent or none, a ligature, another case, a space', () => {
    for (const [one, other] of [
      ['caf\u00e9', 'caf\u00e8'],
      ['caf\u00e9', 'cafe\u0300'],
      ['caf\u00e9', 'cafe'],
      ['\ufb01x', 'fix'],
      ['\u00c9', '\u00e9'],
      ['a\u00a0b', 'a b'],
      ['a', 'a '],
    ]) {
      expect(sameField(one, other)).toBe(false);
      expect(sameField(other, one)).toBe(false);
    }
  });
});

describe('one key in both forms in one object', () => {
  // Terraform cannot have it: the later of the two counts, as in JSON.
  it('counts as one key with the later value', () => {
    const both = { '\u00e9': 1, 'e\u0301': 2 };

    expect(sameField(both, { '\u00e9': 2 })).toBe(true);
    expect(sameField(both, { '\u00e9': 1 })).toBe(false);
  });
});

describe('inTheFormOf', () => {
  const seed = StationBlock.of({
    key: 'build',
    prompt: 'Pr\u00fcfe es.',
    judge: { claims: ['Sch\u00f6n.'] },
  });

  it('keeps the seed’s form for a field that says the same, and joins the accents of one that changes, as Terraform does', () => {
    expect(
      inTheFormOf(seed, {
        key: 'build',
        prompt: 'Pru\u0308fe es gut.',
        judge: { claims: ['Scho\u0308n.'] },
        tools: ['e\u0301'],
      }),
    ).toEqual({
      key: 'build',
      prompt: 'Pr\u00fcfe es gut.',
      judge: { claims: ['Sch\u00f6n.'] },
      tools: ['\u00e9'],
    });
  });

  it('keeps a separate accent of the seed in a field that stays, while another field changes', () => {
    const separate = StationBlock.of({
      key: 'build',
      prompt: 'Pru\u0308fe es.',
      description: 'Pru\u0308ft.',
    });

    expect(
      inTheFormOf(separate, {
        key: 'build',
        prompt: 'Pr\u00fcfe es.',
        description: 'Pru\u0308ft gut.',
      }),
    ).toEqual({
      key: 'build',
      prompt: 'Pru\u0308fe es.',
      description: 'Pr\u00fcft gut.',
    });
  });

  it('changes nothing more when it is applied again', () => {
    const once = inTheFormOf(seed, { key: 'build', prompt: 'Jose\u0301' });

    expect(inTheFormOf(seed, once)).toEqual(once);
  });

  it('adds no field that is left out, keeps one the seed does not have, and leaves what is no block as it is', () => {
    expect(inTheFormOf(seed, { key: 'build' })).toEqual({ key: 'build' });
    expect(inTheFormOf(seed, { key: 'build', model: null })).toEqual({
      key: 'build',
      model: null,
    });
    expect(inTheFormOf(seed, 'nonsense')).toBe('nonsense');
  });
});

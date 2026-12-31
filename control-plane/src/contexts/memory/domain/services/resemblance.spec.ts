import { Resemblance } from '@memory/domain/services/resemblance';
import { describe, expect, it } from 'vitest';

const words = (text: string): ReadonlySet<string> =>
  new Set(text.split(' ').filter(Boolean));

describe('Resemblance', () => {
  it.each([
    ['the opposite', 'stage deploy monday', 'stage deploy tuesday', true],
    [
      'a longer text on the same subject',
      'worker restart deploy',
      'stage queue worker restart deploy keep old limit',
      true,
    ],
    ['one word in common', 'stage deploy monday', 'stage queue drain', false],
    [
      'too little of the shorter text',
      'stage deploy run every merge main branch',
      'stage deploy partner limit raise email invoice',
      false,
    ],
    ['a single word that is the same', 'yarn', 'yarn npm build', true],
    ['no words', '', 'stage deploy', false],
  ])('compares %s', (_, one, other, alike) => {
    expect(Resemblance.alike(words(one), words(other))).toBe(alike);
    expect(Resemblance.alike(words(other), words(one))).toBe(alike);
  });

  it('takes texts for the same only with the same words', () => {
    expect(
      Resemblance.inTheSameWords(words('stage deploy'), words('deploy stage')),
    ).toBe(true);
    expect(
      Resemblance.inTheSameWords(words('stage deploy'), words('stage')),
    ).toBe(false);
    expect(Resemblance.inTheSameWords(words(''), words(''))).toBe(false);
  });
});

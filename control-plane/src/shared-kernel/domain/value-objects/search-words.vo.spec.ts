import { InvalidSearchWordsError } from '@shared-kernel/domain/exceptions/invalid-search-words.error';
import { SearchWords } from '@shared-kernel/domain/value-objects/search-words.vo';
import { describe, expect, it } from 'vitest';

describe('SearchWords', () => {
  it('takes each word once, in lower case', () => {
    expect(SearchWords.of('  Scaffold  the scaffold ').words).toEqual([
      'scaffold',
      'the',
    ]);
  });

  it('rejects an empty search', () => {
    expect(() => SearchWords.of('   ')).toThrow(InvalidSearchWordsError);
  });

  it('rejects one longer than it allows', () => {
    expect(() => SearchWords.of('x'.repeat(201))).toThrow(
      InvalidSearchWordsError,
    );
  });

  it('is found where each word is in one of the texts, in any case', () => {
    const search = SearchWords.of('Bash tool');

    expect(search.foundIn('Runs fail BASH', 'no such tool')).toBe(true);
    expect(search.foundIn('Runs fail bash', null)).toBe(false);
    expect(search.foundIn(null)).toBe(false);
  });
});

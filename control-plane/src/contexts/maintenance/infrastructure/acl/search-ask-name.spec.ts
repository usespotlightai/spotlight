import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import {
  patternAskingAs,
  searchAskNameOf,
} from '@maintenance/infrastructure/acl/search-ask-name';
import { describe, expect, it } from 'vitest';

describe('the name a pattern asks a search under', () => {
  it('names the pattern, and finds the pattern it names', () => {
    const id = PatternId.of('9f1c2a3b-4d5e-6f70-8192-a3b4c5d6e7f8');
    const name = searchAskNameOf(id);

    expect(name).toBe('pattern-9f1c2a3b-4d5e-6f70-8192-a3b4c5d6e7f8');
    expect(patternAskingAs(name)?.equals(id)).toBe(true);
  });

  it('finds no pattern in a name a person asked for, or one it cannot name back', () => {
    expect(patternAskingAs('in-order')).toBeNull();
    expect(patternAskingAs('pattern-')).toBeNull();
    expect(patternAskingAs('pattern-Upper_Case')).toBeNull();
  });
});

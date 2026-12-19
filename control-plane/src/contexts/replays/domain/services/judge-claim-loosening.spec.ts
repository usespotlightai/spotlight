import { loosenedClaimOf } from '@replays/domain/services/judge-claim-loosening';
import { ADDS_TESTS_CLAIM } from '@shared-kernel/domain/value-objects/judge-criteria.vo';
import { describe, expect, it } from 'vitest';

describe('loosening a judge claim stricter than the team (R11-P2-97)', () => {
  it('scopes the claim to where the task asks for it', () => {
    expect(
      loosenedClaimOf('The note says how the team will know when it fails.'),
    ).toBe(
      'The note says how the team will know when it fails, where the task asks for it.',
    );
  });

  it('leaves a claim Spotlight reads by its words, one already scoped, and one that would grow too long', () => {
    expect(loosenedClaimOf(ADDS_TESTS_CLAIM)).toBeNull();
    expect(
      loosenedClaimOf(loosenedClaimOf('The change updates the docs.') ?? ''),
    ).toBeNull();
    expect(loosenedClaimOf(`The note says ${'why '.repeat(120)}.`)).toBeNull();
  });
});

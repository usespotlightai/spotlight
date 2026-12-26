import type { ReviewVerdict } from '@change-review/domain/aggregates/review.aggregate';
import { reviewOn } from '@change-review/domain/services/review-coverage';
import { commitSha } from '@change-review/domain/value-objects/commit-sha.fake-spec';
import type { CommitSha } from '@change-review/domain/value-objects/commit-sha.vo';
import { describe, expect, it } from 'vitest';

const B = commitSha('b');
const C = commitSha('c');

const covering = (
  verdict: ReviewVerdict,
  commit: CommitSha | null,
  body = 'Mine.',
) => reviewOn(C, { verdict, body, commit });

describe('What goes to a pull request for a review', () => {
  it('approves the commit the review covers while the pull request is at it', () => {
    expect(covering('approve', C)).toEqual({
      verdict: 'approve',
      body: 'Mine.',
      commit: C,
      otherwiseOn: null,
      placesLines: true,
    });
  });

  it('comments that it approves the earlier commit where the pull request has moved on', () => {
    expect(covering('approve', B)).toEqual({
      verdict: 'comment',
      body: '**Approves commit `bbbbbbb`.** The pull request is now at `ccccccc`, which this review doesn’t cover, so Spotlight posted it as a comment and not as an approval.\n\nMine.',
      commit: B,
      otherwiseOn: C,
      placesLines: false,
    });
  });

  it('comments that it approves where nobody knows which commit it covers', () => {
    expect(covering('approve', null)).toEqual({
      verdict: 'comment',
      body: '**Approves.** Spotlight doesn’t know which commit this review covers, so it posted it as a comment and not as an approval.\n\nMine.',
      commit: C,
      otherwiseOn: null,
      placesLines: true,
    });
  });

  it.each(['comment', 'request-changes'] as const)(
    'posts a %s as it is on the head, whether or not the commit is known',
    (verdict) => {
      const asItIs = {
        verdict,
        body: 'Mine.',
        commit: C,
        otherwiseOn: null,
        placesLines: true,
      };

      expect(covering(verdict, C)).toEqual(asItIs);
      expect(covering(verdict, null)).toEqual(asItIs);
    },
  );

  it.each(['comment', 'request-changes'] as const)(
    'posts a %s on the earlier commit, saying so, where the pull request has moved on',
    (verdict) => {
      expect(covering(verdict, B)).toEqual({
        verdict,
        body: 'This review covers commit `bbbbbbb`. The pull request is now at `ccccccc`.\n\nMine.',
        commit: B,
        otherwiseOn: C,
        placesLines: false,
      });
    },
  );

  it('says only what it covers where the person wrote no summary', () => {
    expect(covering('comment', B, '').body).toBe(
      'This review covers commit `bbbbbbb`. The pull request is now at `ccccccc`.',
    );
  });
});

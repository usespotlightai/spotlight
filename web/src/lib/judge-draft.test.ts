import { describe, expect, it } from 'vitest';

import {
  draftPullRequestState,
  offersDraft,
  shownRuns,
} from '@/lib/judge-draft';

const run = (runId: string) => ({ runId, title: null });

describe('judge draft (R11-P2-93, R11-P2-97)', () => {
  it('names three runs and counts the rest', () => {
    const { shown, more } = shownRuns(['a', 'b', 'c', 'd', 'e'].map(run));

    expect(shown.map((each) => each.runId)).toEqual(['a', 'b', 'c']);
    expect(more).toBe(2);
    expect(shownRuns([run('a')]).more).toBe(0);
  });

  it('offers a draft that changes a claim, or one a person already proposed', () => {
    const draft = {
      sentBack: null,
      accepted: null,
      proposable: false,
      proposed: null,
    };

    expect(offersDraft(null)).toBe(false);
    expect(offersDraft(draft)).toBe(false);
    expect(offersDraft({ ...draft, proposable: true })).toBe(true);
  });

  it('says what became of the pull request', () => {
    const at = {
      url: 'https://github.com/a/b/pull/1',
      open: true,
      failed: null,
    };

    expect(draftPullRequestState(at)).toBe('open');
    expect(draftPullRequestState({ ...at, url: null })).toBe('opening');
    expect(draftPullRequestState({ ...at, open: false })).toBe('closed');
    expect(
      draftPullRequestState({
        ...at,
        open: false,
        failed: 'Spotlight could not open the pull request.',
      }),
    ).toBe('failed');
  });
});

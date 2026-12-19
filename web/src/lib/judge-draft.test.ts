import { describe, expect, it } from 'vitest';

import {
  draftPullRequestNote,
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

  it('says what became of the pull request, with a link once the host has one', () => {
    const at = {
      url: 'https://github.com/a/b/pull/1',
      state: 'opened' as const,
      reason: null,
    };

    expect(draftPullRequestNote(at)).toEqual({
      text: 'Its pull request is open.',
      url: at.url,
      alert: false,
    });
    expect(
      draftPullRequestNote({ ...at, state: 'opening', url: null }),
    ).toEqual({
      text: 'Spotlight is opening the pull request.',
      url: null,
      alert: false,
    });
    expect(draftPullRequestNote({ ...at, state: 'merged' })).toEqual({
      text: 'Its pull request was merged.',
      url: at.url,
      alert: false,
    });
    expect(draftPullRequestNote({ ...at, state: 'closed' }).text).toBe(
      'Its pull request was closed.',
    );
  });

  it('says why the pull request is blocked or failed', () => {
    const blocked = {
      url: null,
      state: 'blocked' as const,
      reason: 'Spotlight cannot open the pull request yet: the file is gone.',
    };

    expect(draftPullRequestNote(blocked)).toEqual({
      text: blocked.reason,
      url: null,
      alert: true,
    });
    expect(
      draftPullRequestNote({ url: null, state: 'failed', reason: null }).text,
    ).toBe('Spotlight could not open the pull request.');
  });
});

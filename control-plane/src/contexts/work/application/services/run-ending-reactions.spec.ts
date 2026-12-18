import { RunsTranslation } from '@work/application/services/run-ending-reactions';
import { describe, expect, it } from 'vitest';

const UNFETCHED = {
  exitCode: -1,
  failure: 'unfetched',
  message: 'Spotlight could not reach GitHub in 4 tries.',
  stopped: false,
};

describe('RunsTranslation.result', () => {
  // Work reads runs' field, not the run's wording (R11-P1-94).
  it('carries whether GitHub sent Spotlight no answer, as runs said', () => {
    expect(
      RunsTranslation.result({ ...UNFETCHED, githubUnanswered: true })
        .githubUnanswered,
    ).toBe(true);
    expect(
      RunsTranslation.result({ ...UNFETCHED, githubUnanswered: false })
        .githubUnanswered,
    ).toBe(false);
  });

  it('reads an event published before runs said it as GitHub answering', () => {
    expect(RunsTranslation.result(UNFETCHED).githubUnanswered).toBe(false);
  });
});

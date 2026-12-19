import { JudgeDraftBody } from '@replays/application/rendering/judge-draft-body';
import { figuresOf } from '@replays/domain/services/replay-calibration';
import { describe, expect, it } from 'vitest';

describe('the config pull request of a judge draft a person took (R11-P2-97)', () => {
  it('says it is unproved, and quotes the judge’s own reasons for each loosening', () => {
    const body = JudgeDraftBody.of({
      stationKey: 'implementation',
      lineKey: 'delivery',
      added: [],
      loosened: [
        {
          claim: 'The note says how the team will know when it fails.',
          rewrite:
            'The note says how the team will know when it fails, where the task asks for it.',
          failed: 17,
          reasons: ['The task fixes a typo; nothing to monitor.'],
        },
      ],
      before: figuresOf({
        runs: 30,
        succeeded: 12,
        uncorrectedTasks: 15,
        pairedTasks: 15,
        discordantTasks: 0,
        sentBackRuns: 0,
        sentBackSucceeded: 0,
        sentBackTasks: 0,
      }),
    });

    expect(body).toContain('Spotlight did not replay it.');
    expect(body).toContain(
      '## Claims to limit to the task\n\nThe judge failed 18 of 30 replays of runs people accepted.',
    );
    expect(body).toContain(
      '- “The note says how the team will know when it fails.” becomes “The note says how the team will know when it fails, where the task asks for it.”: failed on 17 accepted runs.\n  - The judge said: “The task fixes a typo; nothing to monitor.”',
    );
    expect(body).not.toContain('## Claims to add');
  });
});

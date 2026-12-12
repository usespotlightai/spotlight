import {
  notReplayProvable,
  patternUnmeasured,
  seededForCanary,
} from '@replays/application/rendering/pattern-reproduction';
import { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { describe, expect, it } from 'vitest';

const aimShowing = (shown: number, otherShown: number) =>
  PatternAim.of({
    code: '{"mode":"cost-outlier"}',
    shows: 'The run costs over three times the station’s median',
    gate: 'conditional',
    tasks: [TaskId.of('a'), TaskId.of('b')],
    runs: [],
  }).reproducedAs({ tasks: 2, shown, scored: 4, otherShown, otherScored: 4 });

describe('why a pattern waits for a canary', () => {
  it('says why its numbers make it a rate failure, never that it hits runs at random when it showed on every run (DOP-52)', () => {
    expect(notReplayProvable(aimShowing(1, 0))).toBe(
      'A replay cannot prove a fix for this pattern. The live config’s replays showed the pattern in 1 of 4 replays of 2 of its tasks, and in 0 of 4 replays of the other tasks. It showed in fewer than half the replays of its own tasks, so it does not recur on them, and a replay cannot tell a fix from chance. It waits for a canary on live tasks.',
    );
    expect(notReplayProvable(aimShowing(4, 4))).toBe(
      'A replay cannot prove a fix for this pattern. The live config’s replays showed the pattern in 4 of 4 replays of 2 of its tasks, and in 4 of 4 replays of the other tasks. It showed on every replay, but on too few tasks or replays to tell from chance. It waits for a canary on live tasks.',
    );
    expect(notReplayProvable(aimShowing(3, 4))).toContain(
      'It showed no more often on its own tasks than on the other tasks',
    );
  });
});

describe('why a quiet station’s seed sent a pattern on to a canary (DOP-59)', () => {
  const quiet = (shown: number) =>
    PatternAim.of({
      code: '{"mode":"failing-tool-call","failure":"f"}',
      shows: 'The run calls bash, and the call fails',
      gate: 'yes',
      tasks: [TaskId.of('a'), TaskId.of('b')],
      runs: [],
      quiet: true,
    })
      .reproducedAs({
        tasks: 2,
        shown,
        scored: 4,
        otherShown: 0,
        otherScored: 4,
      })
      .forCanary();

  it('gives what the seed showed and why, and nothing for a canary proposal no seed classed', () => {
    expect(seededForCanary(quiet(1))).toBe(
      'The live config’s replays showed the pattern in 1 of 4 replays of 2 of its tasks, and in 0 of 4 replays of the other tasks. It showed in fewer than half the replays of its own tasks, so it does not recur on them, and a replay cannot tell a fix from chance.',
    );
    expect(seededForCanary(quiet(4))).toContain(
      'Too few of the tasks it held out could decide whether a change cuts it.',
    );
    expect(seededForCanary(aimShowing(1, 0))).toBeNull();
    expect(
      seededForCanary(
        PatternAim.of({
          code: '{"mode":"failing-tool-call","failure":"f"}',
          shows: 'The run calls bash, and the call fails',
          gate: 'yes',
          tasks: [TaskId.of('a')],
          runs: [],
          quiet: true,
        })
          .reproducedAs({
            tasks: 0,
            shown: 0,
            scored: 0,
            otherShown: 0,
            otherScored: 4,
          })
          .forCanary(),
      ),
    ).toBe(
      'No replay of the live config on the pattern’s tasks could be scored on its signal; it scored 4 replays of other tasks.',
    );
  });
});

describe('why a search could not tell whether a replay proves a fix (R9)', () => {
  const unstarted = (scored: number, count: number) =>
    PatternAim.of({
      code: '{"mode":"failing-tool-call","failure":"f"}',
      shows: 'The run calls bash, and the call fails',
      gate: 'yes',
      tasks: [TaskId.of('a'), TaskId.of('b')],
      runs: [],
    }).reproducedAs({
      tasks: Math.min(scored, 2),
      shown: 0,
      scored,
      otherShown: 0,
      otherScored: 0,
      unstarted: count,
    });

  it('says how few of the pattern’s replays started, not that the pattern did not show', () => {
    expect(patternUnmeasured(unstarted(1, 5))).toBe(
      'The search could not tell whether a replay can prove a fix for this pattern. Only 1 of the 6 replays of the pattern’s tasks started. Spotlight asks for another search after a day.',
    );
    expect(patternUnmeasured(unstarted(0, 4))).toBe(
      'The search could not tell whether a replay can prove a fix for this pattern. None of the 4 replays of the pattern’s tasks started. Spotlight asks for another search after a day.',
    );
  });
});

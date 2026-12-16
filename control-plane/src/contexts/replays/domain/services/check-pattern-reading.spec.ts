import {
  checkPatternComparisonsOf,
  checkPatternReadingOf,
  checkPatternRunsOf,
  replayEnded,
} from '@replays/domain/services/check-pattern-reading';
import { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
import type {
  EntryOutcome,
  ReplayOutcome,
} from '@replays/domain/value-objects/replay-outcome.vo';
import type { ReplayState } from '@replays/domain/value-objects/replay-state';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { describe, expect, it } from 'vitest';

const task = (n: number) => TaskId.of(`task_${n}`);

const aim = PatternAim.of({
  code: '{"mode":"failing-tool-call","failure":"f"}',
  shows: 'The run calls cat on a path that is not there',
  gate: 'yes',
  tasks: [task(0), task(1), task(2)],
  runs: [],
});

// shown on the first `shown` runs of tasks 0-2, twice each; task 9 is a control task that always shows it.
const runs = (shown: number) => [
  ...[0, 1, 2, 0, 1, 2].map((n, at) => ({
    taskId: task(n),
    shown: at < shown,
  })),
  { taskId: task(9), shown: true },
];

describe('checkPatternReadingOf (R7-5)', () => {
  it('passes a change that shows the pattern on fewer runs of its own tasks than the live config, and reads only those tasks', () => {
    expect(
      checkPatternReadingOf({
        aim,
        change: runs(1),
        live: runs(5),
        ended: true,
        liveUnstarted: [],
      }),
    ).toEqual({
      shows: aim.shows,
      tasks: 3,
      live: { shown: 5, scored: 6 },
      change: { shown: 1, scored: 6 },
      verdict: 'dropped',
    });
  });

  it('fails a change that does not cut it', () => {
    expect(
      checkPatternReadingOf({
        aim,
        change: runs(5),
        live: runs(5),
        ended: true,
        liveUnstarted: [],
      }).verdict,
    ).toBe('not-dropped');
  });

  it('says the live config did not show it when it did in fewer than half its replays, so only the live rate can prove a fix', () => {
    expect(
      checkPatternReadingOf({
        aim,
        change: runs(0),
        live: runs(2),
        ended: true,
        liveUnstarted: [],
      }).verdict,
    ).toBe('not-reproduced');
  });

  it('is unmeasured, not unreproduced, when most of the live config’s runs of its tasks never started their agent (R9)', () => {
    const live = runs(0).slice(0, 2);

    expect(
      checkPatternReadingOf({
        aim,
        change: runs(0),
        live,
        ended: true,
        liveUnstarted: [task(0), task(1), task(2), task(2)],
      }).verdict,
    ).toBe('unmeasured');
    expect(
      checkPatternReadingOf({
        aim,
        change: runs(0),
        live,
        ended: true,
        liveUnstarted: [task(0), task(9)],
      }).verdict,
    ).toBe('not-reproduced');
  });

  it('runs until both replays ended, and is unmeasured when no run of its tasks was scored', () => {
    expect(
      checkPatternReadingOf({
        aim,
        change: [],
        live: runs(5),
        ended: false,
        liveUnstarted: [],
      }).verdict,
    ).toBe('running');
    expect(
      checkPatternReadingOf({
        aim,
        change: [],
        live: runs(5),
        ended: true,
        liveUnstarted: [],
      }).verdict,
    ).toBe('unmeasured');
  });
});

describe('the runs of a check read on its pattern (R7-5)', () => {
  const entry = (
    n: number,
    change: { hasEnded?: boolean; run?: boolean; steps?: number } = {},
  ) =>
    partial<EntryOutcome>({
      taskId: task(n),
      hasEnded: change.hasEnded ?? true,
      run: change.run === false ? null : RunId.of(`run_${n}`),
      measures: partial<NonNullable<EntryOutcome['measures']>>({
        steps: change.steps ?? 4,
      }),
    });
  const outcome = (
    entries: readonly EntryOutcome[],
    current: ReplayState = 'finished',
  ) => partial<ReplayOutcome>({ entries, current });

  it('reads the ended runs of the pattern’s tasks that took a step', () => {
    expect(
      checkPatternRunsOf(
        aim,
        outcome([
          entry(0),
          entry(1, { steps: 0 }),
          entry(2, { hasEnded: false }),
          entry(0, { run: false }),
          entry(9),
        ]),
      ),
    ).toEqual([{ run: RunId.of('run_0'), taskId: task(0) }]);
  });

  it('reads no run of a pattern a judge marks a claim on', () => {
    const claimed = PatternAim.of({
      code: '{"claim":"c"}',
      shows: 'The pull request leaves the glossary out',
      gate: 'yes',
      tasks: [task(0)],
      runs: [],
      claim: 'The pull request adds the glossary entry',
    });

    expect(checkPatternRunsOf(claimed, outcome([entry(0)]))).toEqual([]);
    expect(checkPatternRunsOf(aim, null)).toEqual([]);
  });

  it('holds each run of the change to the live config’s runs of its task, and to the absolute bar where the task has none (R11-P2-71)', () => {
    const ran = (n: number, id: string) => ({
      ...entry(n),
      run: RunId.of(id),
    });

    expect(
      checkPatternComparisonsOf(
        aim,
        outcome([ran(0, 'change_0'), ran(1, 'change_1')]),
        outcome([
          ran(0, 'live_0a'),
          ran(0, 'live_0b'),
          ran(2, 'live_2'),
          ran(9, 'live_9'),
        ]),
      ),
    ).toEqual([
      {
        run: RunId.of('change_0'),
        taskId: task(0),
        against: [RunId.of('live_0a'), RunId.of('live_0b')],
      },
      { run: RunId.of('change_1'), taskId: task(1) },
    ]);
  });

  it('counts a replay as ended once it is no longer queued or running', () => {
    expect(replayEnded(null)).toBe(false);
    expect(replayEnded(outcome([], 'running'))).toBe(false);
    expect(replayEnded(outcome([], 'queued'))).toBe(false);
    expect(replayEnded(outcome([], 'finished'))).toBe(true);
  });
});

import {
  ConfigChangeOutcome,
  MAX_LOOKUPS,
  type OutcomeSample,
} from '@insights/domain/aggregates/config-change-outcome.aggregate';
import { ConfigChangeOutcomeClosed } from '@insights/domain/events/config-change-outcome-closed.event';
import { ConfigChangeOutcomeConcluded } from '@insights/domain/events/config-change-outcome-concluded.event';
import { ConfigChangeOutcomeOpened } from '@insights/domain/events/config-change-outcome-opened.event';
import { InvalidConfigChangeOutcomeError } from '@insights/domain/exceptions/invalid-config-change-outcome.error';
import {
  type MeasuredRun,
  measureOutcomesOf,
  OUTCOME_WINDOW_RUNS,
  partialOutcomesOf,
  type WindowRun,
} from '@insights/domain/services/change-outcome-verdicts';
import { ConfigChangeOutcomeId } from '@insights/domain/value-objects/config-change-outcome-id.vo';
import { ConfigFingerprint } from '@insights/domain/value-objects/config-fingerprint.vo';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { SourceCommit } from '@shared-kernel/domain/value-objects/source-commit.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const BEFORE = ConfigFingerprint.of('a'.repeat(64));

const AFTER = ConfigFingerprint.of('b'.repeat(64));

const TOOK_EFFECT = new Date('2026-11-10T12:00:00.000Z');

const MINUTE = 60_000;

const station = {
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
  lineId: LineId.of('line_1'),
  stationId: StationId.of('station_1'),
};

const change = {
  before: BEFORE,
  after: AFTER,
  firstRunId: RunId.of('run_after_00'),
  tookEffectAt: TOOK_EFFECT,
};

const PULL_REQUEST = PullRequestUrl.of('https://github.com/acme/config/pull/7');

const COMMIT = SourceCommit.of({
  repository: 'acme/config',
  sha: 'c'.repeat(40),
});

const opened = (): ConfigChangeOutcome =>
  ConfigChangeOutcome.opened({
    id: ConfigChangeOutcomeId.of('outcome_1'),
    station,
    change,
    pullRequest: PULL_REQUEST,
    commit: null,
  });

const openedByCommit = (): ConfigChangeOutcome => {
  const outcome = ConfigChangeOutcome.opened({
    id: ConfigChangeOutcomeId.of('outcome_1'),
    station,
    change,
    pullRequest: null,
    commit: COMMIT,
  });
  outcome.pullEvents();
  return outcome;
};

const found = (number: number, merged: boolean) => ({
  url: PullRequestUrl.of(`https://github.com/acme/config/pull/${number}`),
  merged,
});

const runAt = (
  name: string,
  minutes: number,
  shape: { followUps?: number; sentBack?: boolean } = {},
): MeasuredRun => ({
  runId: RunId.of(name),
  beganAt: new Date(TOOK_EFFECT.getTime() + minutes * MINUTE),
  size: 'small',
  followUps: shape.followUps ?? 0,
  sentBackOrHeld: shape.sentBack ?? false,
  accepted: !(shape.sentBack ?? false),
  cost: { amount: 1, currency: 'USD' },
  asked: false,
  runTimeMs: 20_000,
});

const afterRuns = (
  count: number,
  shape: { followUps?: number; sentBack?: boolean } = {},
): MeasuredRun[] =>
  Array.from({ length: count }, (_, at) =>
    runAt(`run_after_${String(at).padStart(2, '0')}`, at, shape),
  );

const beforeRuns = (count: number): MeasuredRun[] =>
  Array.from({ length: count }, (_, at) =>
    runAt(`run_before_${String(at).padStart(2, '0')}`, -(at + 1)),
  );

const AT = new Date('2026-11-20T00:00:00.000Z');

const LABEL_WAIT_ENDS = new Date('2026-11-27T00:00:00.000Z');

const windowed = (run: MeasuredRun, pending = false): WindowRun => ({
  runId: run.runId,
  beganAt: run.beganAt,
  measured: pending ? null : run,
  waitsUntil: pending ? LABEL_WAIT_ENDS : null,
});

const sampleOf = (sample: {
  before: readonly MeasuredRun[];
  restored?: readonly MeasuredRun[];
  after: readonly (MeasuredRun | WindowRun)[];
  superseded?: boolean;
}): OutcomeSample => ({
  before: sample.before,
  restored: sample.restored ?? [],
  after: sample.after.map((each) =>
    'waitsUntil' in each ? each : windowed(each),
  ),
  superseded: sample.superseded ?? false,
});

describe('ConfigChangeOutcome', () => {
  it('opens collecting, with no run measured yet, and says so', () => {
    const outcome = opened();

    expect(outcome.window).toBe('collecting');
    expect(outcome.collected).toBe(0);
    expect(outcome.closing).toBeNull();
    expect(outcome.pullEvents()).toEqual([
      new ConfigChangeOutcomeOpened(
        outcome.id,
        station.workspaceId,
        station.teamId,
        station.stationId,
      ),
    ]);
  });

  it('opens only on a change to another config', () => {
    expect(() =>
      ConfigChangeOutcome.opened({
        id: ConfigChangeOutcomeId.of('outcome_1'),
        station,
        change: { ...change, after: BEFORE },
        pullRequest: null,
        commit: null,
      }),
    ).toThrow(InvalidConfigChangeOutcomeError);
  });

  it(`keeps collecting, n of ${OUTCOME_WINDOW_RUNS}, until ${OUTCOME_WINDOW_RUNS} runs after the change are measured`, () => {
    const start = opened();
    start.pullEvents();
    const collecting = start.measured(
      sampleOf({
        before: beforeRuns(30),
        after: afterRuns(OUTCOME_WINDOW_RUNS - 1),
      }),
      AT,
    );

    expect(collecting.window).toBe('collecting');
    expect(collecting.collected).toBe(OUTCOME_WINDOW_RUNS - 1);
    expect(collecting.closing).toBeNull();
    expect(collecting.pullEvents()).toEqual([]);
  });

  it('is unchanged by a sample that measures no more runs', () => {
    const collecting = opened().measured(
      sampleOf({ before: beforeRuns(30), after: afterRuns(3) }),
      AT,
    );

    expect(
      collecting.measured(
        sampleOf({ before: beforeRuns(30), after: afterRuns(3) }),
        AT,
      ),
    ).toBe(collecting);
  });

  it('counts no run that began before the change took effect toward its window', () => {
    const collecting = opened().measured(
      sampleOf({
        before: [],
        after: [
          ...afterRuns(4),
          runAt('run_after_00', -1),
          runAt('run_early', -5),
        ],
      }),
      AT,
    );

    expect(collecting.collected).toBe(4);
  });

  it(`closes at ${OUTCOME_WINDOW_RUNS} runs with one verdict for each measure over the first ${OUTCOME_WINDOW_RUNS} runs, and reads worse where one is worse`, () => {
    const start = opened();
    start.pullEvents();
    const before = beforeRuns(30);
    const window = afterRuns(OUTCOME_WINDOW_RUNS, { followUps: 3 });
    const closed = start.measured(
      sampleOf({ before, after: [...window, ...afterRuns(12).slice(10)] }),
      AT,
    );

    expect(closed.window).toBe('closed');
    expect(closed.collected).toBe(OUTCOME_WINDOW_RUNS);
    expect(closed.closing).toEqual({
      at: AT,
      window: 'closed',
      baseline: 'previous-config',
      measures: measureOutcomesOf(before, window, 'outcome_1'),
    });
    expect(closed.worse).toBe(true);
    expect(closed.pullEvents()).toEqual([
      new ConfigChangeOutcomeClosed(
        closed.id,
        station.workspaceId,
        station.teamId,
        station.stationId,
        true,
      ),
      new ConfigChangeOutcomeConcluded(
        closed.id,
        station.workspaceId,
        station.teamId,
        station.stationId,
        true,
      ),
    ]);
  });

  it('waits for a late label on an early run, and closes over the first runs once it has it', () => {
    const runs = afterRuns(OUTCOME_WINDOW_RUNS + 1);
    const [first, ...rest] = runs;
    const late = present(first);
    const waiting = opened().measured(
      sampleOf({
        before: beforeRuns(30),
        after: [windowed(late, true), ...rest],
      }),
      AT,
    );
    const closed = waiting.measured(
      sampleOf({ before: beforeRuns(30), after: runs }),
      AT,
    );

    expect(waiting.window).toBe('collecting');
    expect(waiting.collected).toBe(OUTCOME_WINDOW_RUNS);
    expect(waiting.remeasureAt).toEqual(LABEL_WAIT_ENDS);
    expect(closed.window).toBe('closed');
    expect(closed.remeasureAt).toBeNull();
    expect(closed.closing?.measures).toEqual(
      measureOutcomesOf(
        beforeRuns(30),
        runs.slice(0, OUTCOME_WINDOW_RUNS),
        'outcome_1',
      ),
    );
  });

  it('passes over a run that never gets a label', () => {
    const [first, ...rest] = afterRuns(OUTCOME_WINDOW_RUNS + 1);
    const closed = opened().measured(
      sampleOf({
        before: beforeRuns(30),
        after: [
          { ...windowed(present(first), true), waitsUntil: null },
          ...rest,
        ],
      }),
      AT,
    );

    expect(closed.window).toBe('closed');
    expect(closed.collected).toBe(OUTCOME_WINDOW_RUNS);
  });

  it('closes as superseded, with partial numbers and no verdict, once a newer change took effect and its runs are settled', () => {
    const start = opened();
    start.pullEvents();
    const before = beforeRuns(30);
    const window = afterRuns(4, { sentBack: true });
    const superseded = start.measured(
      sampleOf({ before, after: window, superseded: true }),
      AT,
    );

    expect(superseded.window).toBe('superseded');
    expect(superseded.collected).toBe(4);
    expect(superseded.worse).toBe(false);
    expect(superseded.closing).toEqual({
      at: AT,
      window: 'superseded',
      baseline: 'previous-config',
      measures: partialOutcomesOf(before, window, 'outcome_1'),
    });
    expect(
      superseded.closing?.measures.every(
        (each) =>
          each.verdict === null &&
          each.difference === null &&
          each.uncompared === 'superseded',
      ),
    ).toBe(true);
    expect(
      superseded.pullEvents().map((each) => each.constructor.name),
    ).toEqual(['ConfigChangeOutcomeClosed', 'ConfigChangeOutcomeConcluded']);
  });

  it('keeps collecting while superseded if a run still waits for its label', () => {
    const [first, ...rest] = afterRuns(4);
    const waiting = opened().measured(
      sampleOf({
        before: beforeRuns(30),
        after: [windowed(present(first), true), ...rest],
        superseded: true,
      }),
      AT,
    );

    expect(waiting.window).toBe('collecting');
    expect(waiting.collected).toBe(3);
    expect(waiting.remeasureAt).toEqual(LABEL_WAIT_ENDS);
  });

  it('measures again only when the end of a label wait could close the window', () => {
    const [first, ...rest] = afterRuns(4);
    const short = opened().measured(
      sampleOf({
        before: beforeRuns(30),
        after: [windowed(present(first), true), ...rest],
      }),
      AT,
    );
    const sooner = new Date(LABEL_WAIT_ENDS.getTime() - 60_000);
    const [one, two, ...others] = afterRuns(OUTCOME_WINDOW_RUNS + 2);
    const full = opened().measured(
      sampleOf({
        before: beforeRuns(30),
        after: [
          windowed(present(one), true),
          { ...windowed(present(two), true), waitsUntil: sooner },
          ...others,
        ],
      }),
      AT,
    );

    expect(short.window).toBe('collecting');
    expect(short.remeasureAt).toBeNull();
    expect(full.window).toBe('collecting');
    expect(full.remeasureAt).toEqual(sooner);
    expect(() =>
      ConfigChangeOutcome.rehydrate({
        id: full.id,
        station: full.station,
        change: full.change,
        link: full.link,
        collected: OUTCOME_WINDOW_RUNS,
        closing: opened().measured(
          sampleOf({
            before: beforeRuns(30),
            after: afterRuns(OUTCOME_WINDOW_RUNS),
          }),
          AT,
        ).closing,
        remeasureAt: sooner,
        version: 1,
      }),
    ).toThrow(InconsistentStateError);
  });

  it('rehydrates a superseded outcome only below a full window and without a verdict', () => {
    const superseded = opened().measured(
      sampleOf({
        before: beforeRuns(30),
        after: afterRuns(4),
        superseded: true,
      }),
      AT,
    );
    const closed = opened().measured(
      sampleOf({
        before: beforeRuns(30),
        after: afterRuns(OUTCOME_WINDOW_RUNS),
      }),
      AT,
    );
    const parts = {
      remeasureAt: null,
      id: superseded.id,
      station,
      change,
      link: { pullRequest: null, commit: null, lookups: 0, job: null },
      version: 1,
    };

    expect(
      ConfigChangeOutcome.rehydrate({
        ...parts,
        collected: 4,
        closing: superseded.closing,
      }).window,
    ).toBe('superseded');
    expect(() =>
      ConfigChangeOutcome.rehydrate({
        ...parts,
        collected: OUTCOME_WINDOW_RUNS,
        closing: { ...present(closed.closing), window: 'superseded' },
      }),
    ).toThrow(InconsistentStateError);
    expect(() =>
      ConfigChangeOutcome.rehydrate({
        ...parts,
        collected: 4,
        closing: { ...present(superseded.closing), window: 'closed' },
      }),
    ).toThrow(InconsistentStateError);
  });

  it('rehydrates a closed outcome with a verdict on each measure it compared and none on one it could not', () => {
    const closed = opened().measured(
      sampleOf({
        before: beforeRuns(30),
        after: afterRuns(OUTCOME_WINDOW_RUNS),
      }),
      AT,
    );
    const closing = present(closed.closing);
    const [first, ...rest] = closing.measures;
    const parts = {
      remeasureAt: null,
      id: closed.id,
      station,
      change,
      link: { pullRequest: null, commit: null, lookups: 0, job: null },
      collected: OUTCOME_WINDOW_RUNS,
      version: 1,
    };
    const uncompared = {
      ...present(first),
      difference: null,
      verdict: null,
      uncompared: 'few-runs-before' as const,
    };

    expect(
      ConfigChangeOutcome.rehydrate({
        ...parts,
        closing: { ...closing, measures: [uncompared, ...rest] },
      }).closing?.measures[0]?.verdict,
    ).toBeNull();
    expect(() =>
      ConfigChangeOutcome.rehydrate({
        ...parts,
        closing: {
          ...closing,
          measures: [
            { ...uncompared, verdict: 'no-clear-difference' },
            ...rest,
          ],
        },
      }),
    ).toThrow(InconsistentStateError);
    expect(() =>
      ConfigChangeOutcome.rehydrate({
        ...parts,
        closing: {
          ...closing,
          measures: [{ ...present(first), verdict: null }, ...rest],
        },
      }),
    ).toThrow(InconsistentStateError);
    expect(() =>
      ConfigChangeOutcome.rehydrate({
        ...parts,
        closing: {
          ...closing,
          measures: [{ ...uncompared, uncompared: null }, ...rest],
        },
      }),
    ).toThrow(InconsistentStateError);
  });

  describe('a change that brings back an earlier config', () => {
    const restoredRuns = (count: number): MeasuredRun[] =>
      Array.from({ length: count }, (_, at) =>
        runAt(`run_restored_${String(at).padStart(2, '0')}`, -(1000 + at)),
      );

    it('compares with the earlier runs of the config it brings back when the config before ran too few runs', () => {
      const before = beforeRuns(OUTCOME_WINDOW_RUNS - 2);
      const restored = restoredRuns(40);
      const after = afterRuns(OUTCOME_WINDOW_RUNS);
      const closed = opened().measured(
        sampleOf({ before, restored, after }),
        AT,
      );
      const compared = [...restored]
        .sort((one, other) => one.beganAt.getTime() - other.beganAt.getTime())
        .slice(-30);

      expect(closed.closing).toEqual({
        at: AT,
        window: 'closed',
        baseline: 'restored-config',
        measures: measureOutcomesOf(compared, after, 'outcome_1'),
      });
      expect(
        closed.closing?.measures.every(
          (each) => each.verdict !== null && each.runsBefore === 30,
        ),
      ).toBe(true);
    });

    it('compares with the config before it when that config ran enough runs', () => {
      const closed = opened().measured(
        sampleOf({
          before: beforeRuns(OUTCOME_WINDOW_RUNS),
          restored: restoredRuns(40),
          after: afterRuns(OUTCOME_WINDOW_RUNS),
        }),
        AT,
      );

      expect(closed.closing?.baseline).toBe('previous-config');
      expect(closed.closing?.measures[0]?.runsBefore).toBe(OUTCOME_WINDOW_RUNS);
    });

    it('compares nothing, and says the runs before were too few, when neither config ran enough runs', () => {
      const closed = opened().measured(
        sampleOf({
          before: beforeRuns(8),
          restored: restoredRuns(OUTCOME_WINDOW_RUNS - 1),
          after: afterRuns(OUTCOME_WINDOW_RUNS),
        }),
        AT,
      );

      expect(closed.closing?.baseline).toBe('previous-config');
      expect(
        closed.closing?.measures.map((each) => [each.verdict, each.uncompared]),
      ).toEqual(closed.closing?.measures.map(() => [null, 'few-runs-before']));
    });
  });

  it('keeps its verdicts once closed', () => {
    const closed = opened().measured(
      sampleOf({
        before: beforeRuns(30),
        after: afterRuns(OUTCOME_WINDOW_RUNS),
      }),
      AT,
    );

    expect(
      closed.measured(
        sampleOf({
          before: beforeRuns(30),
          after: afterRuns(OUTCOME_WINDOW_RUNS, { sentBack: true }),
        }),
        new Date(AT.getTime() + MINUTE),
      ),
    ).toBe(closed);
    expect(closed.worse).toBe(false);
  });

  it('takes effect earlier when a run of the new config that began sooner ends later, and never moves once closed', () => {
    const earlier = {
      runId: RunId.of('run_sooner'),
      beganAt: new Date(TOOK_EFFECT.getTime() - MINUTE),
    };
    const moved = opened().startedAfter(change.before, earlier);
    const closed = opened().measured(
      sampleOf({
        before: beforeRuns(30),
        after: afterRuns(OUTCOME_WINDOW_RUNS),
      }),
      AT,
    );

    expect(moved.change).toMatchObject({
      firstRunId: earlier.runId,
      tookEffectAt: earlier.beganAt,
    });
    expect(
      moved.startedAfter(change.before, {
        runId: RunId.of('run_later'),
        beganAt: TOOK_EFFECT,
      }),
    ).toBe(moved);
    expect(closed.startedAfter(change.before, earlier)).toBe(closed);
  });

  it('follows a config that ends later between the old config and this change, and never follows the config it changes to', () => {
    const between = ConfigFingerprint.of('c'.repeat(64));
    const start = { runId: change.firstRunId, beganAt: TOOK_EFFECT };
    const followed = opened().startedAfter(between, start);

    expect(followed.change).toMatchObject({
      before: between,
      after: AFTER,
      firstRunId: change.firstRunId,
    });
    expect(followed.startedAfter(between, start)).toBe(followed);
    expect(() => opened().startedAfter(AFTER, start)).toThrow(
      InvalidConfigChangeOutcomeError,
    );
  });

  it('rehydrates only a consistent window', () => {
    const closed = opened().measured(
      sampleOf({
        before: beforeRuns(30),
        after: afterRuns(OUTCOME_WINDOW_RUNS),
      }),
      AT,
    );
    const parts = {
      remeasureAt: null,
      id: closed.id,
      station,
      change,
      link: { pullRequest: null, commit: null, lookups: 0, job: null },
      version: 3,
    };

    expect(
      ConfigChangeOutcome.rehydrate({
        ...parts,
        collected: OUTCOME_WINDOW_RUNS,
        closing: closed.closing,
      }).window,
    ).toBe('closed');
    expect(() =>
      ConfigChangeOutcome.rehydrate({
        ...parts,
        collected: OUTCOME_WINDOW_RUNS + 1,
        closing: null,
      }),
    ).toThrow(InconsistentStateError);
    expect(() =>
      ConfigChangeOutcome.rehydrate({
        ...parts,
        collected: OUTCOME_WINDOW_RUNS - 1,
        closing: closed.closing,
      }),
    ).toThrow(InconsistentStateError);
    expect(() =>
      ConfigChangeOutcome.rehydrate({
        ...parts,
        collected: OUTCOME_WINDOW_RUNS,
        closing: {
          at: AT,
          window: 'closed',
          baseline: 'previous-config',
          measures: closed.closing?.measures.slice(1) ?? [],
        },
      }),
    ).toThrow(InconsistentStateError);
  });

  it('rehydrates an outcome closed before the newer measures, with only the measures it had, in their order', () => {
    const closed = opened().measured(
      sampleOf({
        before: beforeRuns(30),
        after: afterRuns(OUTCOME_WINDOW_RUNS),
      }),
      AT,
    );
    const measures = present(closed.closing).measures;
    const parts = {
      remeasureAt: null,
      id: closed.id,
      station,
      change,
      link: { pullRequest: null, commit: null, lookups: 0, job: null },
      collected: OUTCOME_WINDOW_RUNS,
      version: 3,
    };
    const closedWith = (kept: typeof measures) =>
      ConfigChangeOutcome.rehydrate({
        ...parts,
        closing: {
          at: AT,
          window: 'closed',
          baseline: 'previous-config',
          measures: kept,
        },
      });

    expect(measures.map((each) => each.measure)).toEqual([
      'follow-ups-per-run',
      'sent-back-or-held-rate',
      'cost-per-accepted-run',
      'asked-a-person-rate',
      'run-time',
    ]);
    expect(closedWith(measures.slice(0, 3)).closing?.measures).toHaveLength(3);
    expect(() => closedWith(measures.slice(0, 2))).toThrow(
      InconsistentStateError,
    );
    expect(() =>
      closedWith([...measures.slice(0, 3), ...measures.slice(4)]),
    ).toThrow(InconsistentStateError);
  });

  describe('its pull request, found from the commit the config came from', () => {
    it('opens with a lookup due now, and is not settled', () => {
      const outcome = openedByCommit();

      expect(outcome.link).toMatchObject({
        pullRequest: null,
        commit: COMMIT,
        lookups: 0,
      });
      expect(outcome.hasPendingJob).toBe(true);
      expect(outcome.settled).toBe(false);
    });

    it('opens settled when it knows its pull request, or has no commit to look it up by', () => {
      const unknown = ConfigChangeOutcome.opened({
        id: ConfigChangeOutcomeId.of('outcome_1'),
        station,
        change,
        pullRequest: null,
        commit: null,
      });

      expect(opened().settled).toBe(true);
      expect(unknown.settled).toBe(true);
    });

    it('takes the merged pull request over the others', () => {
      const linked = openedByCommit().linkedBy(
        [found(3, false), found(9, true)],
        AT,
      );

      expect(linked.link).toMatchObject({
        pullRequest: found(9, true).url,
        lookups: 1,
        job: null,
      });
      expect(linked.settled).toBe(true);
    });

    it('looks up again 1, 5 and 30 minutes after it finds none, and then gives up', () => {
      let outcome = openedByCommit();
      const dueAt: (Date | null | undefined)[] = [];

      for (let lookup = 0; lookup < MAX_LOOKUPS; lookup += 1) {
        outcome = outcome.linkedBy([], AT);
        dueAt.push(outcome.link.job?.nextAttemptAt);
      }

      expect(dueAt).toEqual([
        new Date(AT.getTime() + MINUTE),
        new Date(AT.getTime() + 5 * MINUTE),
        new Date(AT.getTime() + 30 * MINUTE),
        undefined,
      ]);
      expect(outcome.link).toMatchObject({
        pullRequest: null,
        lookups: MAX_LOOKUPS,
      });
      expect(outcome.settled).toBe(true);
    });

    it('concludes once closed and settled, in either order, and only once', () => {
      const sample = {
        before: beforeRuns(30),
        after: afterRuns(OUTCOME_WINDOW_RUNS),
      };
      const concludedOf = (outcome: ConfigChangeOutcome) =>
        outcome
          .pullEvents()
          .filter((event) => event instanceof ConfigChangeOutcomeConcluded);

      const closedFirst = openedByCommit().measured(sampleOf(sample), AT);
      expect(concludedOf(closedFirst)).toEqual([]);
      const thenLinked = closedFirst.linkedBy([found(9, true)], AT);
      expect(concludedOf(thenLinked)).toHaveLength(1);
      expect(concludedOf(thenLinked.linkedBy([found(9, true)], AT))).toEqual(
        [],
      );

      const linkedFirst = openedByCommit().linkedBy([found(9, true)], AT);
      expect(concludedOf(linkedFirst)).toEqual([]);
      expect(
        concludedOf(linkedFirst.measured(sampleOf(sample), AT)),
      ).toHaveLength(1);
    });

    it('settles with no pull request when its lookup is dead-lettered', () => {
      const closed = openedByCommit().measured(
        sampleOf({
          before: beforeRuns(30),
          after: afterRuns(OUTCOME_WINDOW_RUNS),
        }),
        AT,
      );
      closed.pullEvents();
      const dead = closed.deadLetter();

      expect(dead.link).toMatchObject({ pullRequest: null, job: null });
      expect(dead.pullEvents()).toHaveLength(1);
    });

    it('rehydrates a lookup only for a commit with no pull request and lookups left', () => {
      const pending = openedByCommit();
      const parts = {
        remeasureAt: null,
        id: pending.id,
        station,
        change,
        collected: 0,
        closing: null,
        version: 1,
      };

      expect(() =>
        ConfigChangeOutcome.rehydrate({
          ...parts,
          link: { ...pending.link, commit: null },
        }),
      ).toThrow(InconsistentStateError);
      expect(() =>
        ConfigChangeOutcome.rehydrate({
          ...parts,
          link: { ...pending.link, pullRequest: PULL_REQUEST },
        }),
      ).toThrow(InconsistentStateError);
      expect(() =>
        ConfigChangeOutcome.rehydrate({
          ...parts,
          link: { ...pending.link, lookups: MAX_LOOKUPS },
        }),
      ).toThrow(InconsistentStateError);
    });
  });
});

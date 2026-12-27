import type {
  RunMeasure,
  RunMeasuresPort,
} from '@maintenance/application/ports/run-measures.port';
import type { RunTrailsPort } from '@maintenance/application/ports/run-trails.port';
import type { UsageDigestsPort } from '@maintenance/application/ports/usage-digests.port';
import { PatternSignals } from '@maintenance/application/services/pattern-signals.service';
import type { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { toolFailureKeyOf } from '@maintenance/domain/aggregates/run-digest.aggregate';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import { runDigestOf } from '@maintenance/domain/services/run-digests';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import type { RecordedRun } from '@maintenance/domain/value-objects/digest-read';
import { DIGEST_SHAPE } from '@maintenance/domain/value-objects/digest-shape';
import type { PatternSignal } from '@maintenance/domain/value-objects/failure-mode';
import type {
  TrailAttempt,
  TrailRead,
} from '@maintenance/domain/value-objects/run-trail';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-03T12:00:00.000Z');

const MISSING =
  '<tool_use_error>Error: No such tool available: bash. Tool names are case-sensitive: call Bash instead.</tool_use_error>';

const trailCalling = (tool: string, failed: boolean): TrailAttempt => ({
  steps: 3,
  calls: [
    {
      step: 1,
      journalStep: 1,
      subagentId: null,
      server: null,
      tool,
      kind: 'execute',
      title: 'ls',
      paths: [],
      input: JSON.stringify({ command: 'ls' }),
      inputCut: false,
      output: {
        head: failed ? MISSING : 'README.md',
        omittedLines: 0,
        tail: '',
        failureLines: failed ? [MISSING] : [],
      },
      failed,
      startedAt: NOW,
    },
  ],
  spending: [],
  timing: null,
});

const digestOf = (trail: TrailAttempt, runId = 'run_x', attempt = 1) =>
  runDigestOf(
    {
      runId: RunId.of(runId),
      attempt,
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
      taskId: TaskId.of(`task_${runId}`),
      recordedAt: NOW,
      trail,
    },
    { digestedAt: NOW, shape: DIGEST_SHAPE },
  );

const failureOf = (trail: TrailAttempt): string => {
  const [failure] = runDigestOf(
    {
      runId: RunId.of('run_x'),
      attempt: 1,
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
      taskId: TaskId.of('task_x'),
      recordedAt: NOW,
      trail,
    },
    { digestedAt: NOW, shape: DIGEST_SHAPE },
  ).failures;

  return toolFailureKeyOf(failure);
};

const setup = (input: {
  attempts: Readonly<Record<string, readonly number[]>>;
  trails: Readonly<Record<string, TrailRead>>;
  measures?: Readonly<Record<string, RunMeasure>>;
  patterns?: ReadonlyMap<string, Pattern>;
  corrections?: readonly Correction[];
  recorded?: readonly RecordedRun[];
}) => {
  const read: string[] = [];
  const trails = partial<RunTrailsPort>({
    recordedAttemptsOf: async () => new Map(Object.entries(input.attempts)),
    trailOf: async (runId: RunId, attempt: number) => {
      read.push(`${runId.value}:${attempt}`);

      if (
        runId.value === 'broken' ||
        (runId.value === 'half' && attempt === 2)
      ) {
        throw new Error('journal could not be built');
      }

      return input.trails[runId.value] ?? { kind: 'missing' };
    },
  });
  const measured: string[][] = [];
  const measures: RunMeasuresPort = {
    of: async (runIds) => {
      measured.push(runIds.map((each) => each.value));
      return new Map(Object.entries(input.measures ?? {}));
    },
  };

  const windows: unknown[] = [];
  const digests: UsageDigestsPort = {
    between: async (_place, window) => {
      windows.push(window);
      return { runs: input.recorded ?? [], cut: null };
    },
  };

  return {
    read,
    windows,
    measured,
    signals: new PatternSignals(
      trails,
      measures,
      partial<PatternRepository>({
        find: async (id: { readonly value: string }) =>
          input.patterns?.get(id.value) ?? null,
      }),
      partial<CorrectionRepository>({
        find: async (ids: readonly CorrectionId[]) =>
          (input.corrections ?? []).filter((each) =>
            ids.some((id) => id.equals(each.id)),
          ),
      }),
      digests,
      { now: () => NOW, sleep: async () => {} },
      partial<LoggerPort>({ warn: () => {} }),
    ),
  };
};

const runs = (...ids: string[]) =>
  ids.map((id) => ({ runId: RunId.of(id), taskId: TaskId.of(`task_${id}`) }));

const scoredOf = (
  signals: PatternSignals,
  signal: PatternSignal,
  ids: readonly string[],
) =>
  signals.scored({
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    signal,
    runs: runs(...ids),
  });

describe('scoring runs on a pattern signal', () => {
  it('reads each attempt of a run from its journal, as the usage detectors digest it', async () => {
    const failing = trailCalling('bash', true);
    const { signals, read } = setup({
      attempts: { hit: [1, 2], clean: [1] },
      trails: {
        hit: { kind: 'read', trail: failing },
        clean: { kind: 'read', trail: trailCalling('Bash', false) },
      },
    });

    const scored = await scoredOf(
      signals,
      { mode: 'failing-tool-call', failure: failureOf(failing) },
      ['hit', 'clean', 'unrecorded'],
    );

    expect([...scored.entries()]).toEqual([
      ['hit', true],
      ['clean', false],
      ['unrecorded', null],
    ]);
    expect([...read].sort()).toEqual(['clean:1', 'hit:1', 'hit:2']);
  });

  it('leaves a run whose journal is missing or cannot be read unscored, and scores the others', async () => {
    const { signals } = setup({
      attempts: { gone: [1], broken: [1], clean: [1] },
      trails: { clean: { kind: 'read', trail: trailCalling('Bash', false) } },
    });

    const scored = await scoredOf(
      signals,
      { mode: 'failing-tool-call', failure: 'f' },
      ['gone', 'broken', 'clean'],
    );

    expect([...scored.values()]).toEqual([null, null, false]);
  });

  it('leaves a run unscored when one of its attempts cannot be read, as the signal may show there', async () => {
    const { signals } = setup({
      attempts: { half: [1, 2] },
      trails: { half: { kind: 'read', trail: trailCalling('Bash', false) } },
    });

    const scored = await scoredOf(
      signals,
      { mode: 'failing-tool-call', failure: 'f' },
      ['half'],
    );

    expect([...scored.values()]).toEqual([null]);
  });

  it('scores context and cost from what the run measured, without reading its journal', async () => {
    const { signals, read } = setup({
      attempts: {},
      trails: {},
      measures: {
        full: {
          context: { tokens: 150_000, window: 200_000, overflowed: false },
          cost: null,
        },
        light: {
          context: { tokens: 20_000, window: 200_000, overflowed: false },
          cost: null,
        },
      },
    });

    const scored = await scoredOf(
      signals,
      { mode: 'context-pressure', share: 0.6 },
      ['full', 'light', 'unmeasured'],
    );

    expect([...scored.values()]).toEqual([true, false, null]);
    expect(read).toEqual([]);
  });

  it('compares a replayed run’s cost with the live config’s replays of its task, and a run compared with none with the bar', async () => {
    const usd = (amount: number) => ({
      context: null,
      cost: { amount, currency: 'USD' },
    });
    const { signals, measured } = setup({
      attempts: {},
      trails: {},
      measures: {
        cheaper: usd(0.3),
        alike: usd(0.6),
        unpaired: usd(0.3),
        live: usd(0.3),
        seed_1: usd(0.6),
        seed_2: usd(0.8),
      },
    });
    const task = TaskId.of('task_1');

    const scored = await signals.scored({
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
      signal: { mode: 'cost-outlier', amount: 0.25, currency: 'USD', times: 4 },
      runs: [
        ...['cheaper', 'alike'].map((id) => ({
          runId: RunId.of(id),
          taskId: task,
          against: [RunId.of('seed_1'), RunId.of('seed_2')],
        })),
        { runId: RunId.of('unpaired'), taskId: task, against: [] },
        { runId: RunId.of('live'), taskId: task },
      ],
    });

    expect(Object.fromEntries(scored)).toEqual({
      cheaper: false,
      alike: true,
      unpaired: null,
      live: true,
    });
    // Runs compared with the same live runs measure each once (R11-P2-71).
    expect(measured).toEqual([
      ['cheaper', 'alike', 'unpaired', 'live', 'seed_1', 'seed_2'],
    ]);
  });

  it('shows a pattern of corrections on a live run once one of its own corrections faults it, and tells nothing of the others, as one may still come', async () => {
    const correction = (id: string, run: string, faults = true) =>
      partial<Correction>({
        id: CorrectionId.of(id),
        runId: RunId.of(run),
        faultsItsRun: faults,
      });
    const pattern = partial<Pattern>({
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
      members: ['c1', 'c2'].map((id) => ({
        correctionId: CorrectionId.of(id),
        taskId: TaskId.of('task'),
        stationId: partial({}),
        at: NOW,
        by: 'person' as const,
        revert: false,
      })),
    });
    const { signals, read } = setup({
      attempts: {},
      trails: {},
      patterns: new Map([['pattern_1', pattern]]),
      corrections: [
        correction('c1', 'corrected'),
        correction('c2', 'thanked', false),
        correction('c3', 'other'),
      ],
    });
    const claim = { mode: 'judged-claim', claim: 'c' } as const;

    expect([
      ...(
        await scoredOf(signals, { ...claim, pattern: 'pattern_1' }, [
          'corrected',
          'thanked',
          'other',
        ])
      ).values(),
    ]).toEqual([true, null, null]);
    expect([
      ...(
        await scoredOf(signals, { ...claim, pattern: 'gone' }, ['corrected'])
      ).values(),
    ]).toEqual([null]);
    expect(read).toEqual([]);
  });
});

describe('the recurrences of a pattern signal at a station (DOP-25)', () => {
  const PLACE = {
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    stationId: StationId.of('station_1'),
  };
  const WINDOW = { from: new Date(NOW.getTime() - 1_000), to: NOW };
  const recordedRun = (
    id: string,
    trail: TrailAttempt | null,
    attempts: readonly number[] = [1],
  ): RecordedRun => ({
    runId: RunId.of(id),
    taskId: TaskId.of(`task_${id}`),
    beganAt: NOW,
    agentFingerprint: null,
    attempts,
    digests: trail === null ? [] : [digestOf(trail, id)],
  });

  it('counts the runs whose stored digests show the signal, of those digested on every attempt, without reading a journal', async () => {
    const failing = trailCalling('bash', true);
    const { signals, read, windows } = setup({
      attempts: {},
      trails: {},
      recorded: [
        recordedRun('hit_1', failing),
        recordedRun('hit_2', failing),
        recordedRun('clean', trailCalling('Bash', false)),
        recordedRun('undigested', null),
        recordedRun('half', failing, [1, 2]),
      ],
    });

    expect(
      await signals.recurrencesAtStation(
        PLACE,
        { mode: 'failing-tool-call', failure: failureOf(failing) },
        [WINDOW],
      ),
    ).toEqual([{ count: 2, runs: 3, cut: false }]);
    expect(windows).toEqual([
      { after: WINDOW.from, until: WINDOW.to, runs: 2_000 },
    ]);
    expect(read).toEqual([]);
  });

  it('counts context pressure from what the runs measured', async () => {
    const { signals } = setup({
      attempts: {},
      trails: {},
      recorded: [recordedRun('full', null, []), recordedRun('light', null, [])],
      measures: {
        full: {
          context: { tokens: 150_000, window: 200_000, overflowed: false },
          cost: null,
        },
        light: {
          context: { tokens: 20_000, window: 200_000, overflowed: false },
          cost: null,
        },
      },
    });

    expect(
      await signals.recurrencesAtStation(
        PLACE,
        { mode: 'context-pressure', share: 0.6 },
        [WINDOW, WINDOW],
      ),
    ).toEqual([
      { count: 1, runs: 2, cut: false },
      { count: 1, runs: 2, cut: false },
    ]);
  });

  it('counts cost outliers from what the runs cost, in the pattern’s currency only', async () => {
    const { signals } = setup({
      attempts: {},
      trails: {},
      recorded: [
        recordedRun('dear', null, []),
        recordedRun('cheap', null, []),
        recordedRun('other', null, []),
      ],
      measures: {
        dear: { context: null, cost: { amount: 3, currency: 'USD' } },
        cheap: { context: null, cost: { amount: 0.5, currency: 'USD' } },
        other: { context: null, cost: { amount: 9, currency: 'EUR' } },
      },
    });

    expect(
      await signals.recurrencesAtStation(
        PLACE,
        { mode: 'cost-outlier', amount: 2, currency: 'USD' },
        [WINDOW],
      ),
    ).toEqual([{ count: 1, runs: 2, cut: false }]);
  });
});

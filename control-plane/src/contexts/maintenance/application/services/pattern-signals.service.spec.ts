import type {
  RunMeasure,
  RunMeasuresPort,
} from '@maintenance/application/ports/run-measures.port';
import type { RunTrailsPort } from '@maintenance/application/ports/run-trails.port';
import { PatternSignals } from '@maintenance/application/services/pattern-signals.service';
import { toolFailureKeyOf } from '@maintenance/domain/aggregates/run-digest.aggregate';
import { runDigestOf } from '@maintenance/domain/services/run-digests';
import { DIGEST_SHAPE } from '@maintenance/domain/value-objects/digest-shape';
import type { PatternSignal } from '@maintenance/domain/value-objects/failure-mode';
import type {
  TrailAttempt,
  TrailRead,
} from '@maintenance/domain/value-objects/run-trail';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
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
}) => {
  const read: string[] = [];
  const trails = partial<RunTrailsPort>({
    recordedAttemptsOf: async () => new Map(Object.entries(input.attempts)),
    trailOf: async (runId: RunId, attempt: number) => {
      read.push(`${runId.value}:${attempt}`);

      if (runId.value === 'broken') {
        throw new Error('journal could not be built');
      }

      return input.trails[runId.value] ?? { kind: 'missing' };
    },
  });
  const measures: RunMeasuresPort = {
    of: async () => new Map(Object.entries(input.measures ?? {})),
  };

  return {
    read,
    signals: new PatternSignals(
      trails,
      measures,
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
});

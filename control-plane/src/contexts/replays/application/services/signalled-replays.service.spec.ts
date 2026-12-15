import { QUIET } from '@replays/application/services/replays.fake-spec';
import { SignalledReplays } from '@replays/application/services/signalled-replays.service';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
import type { ReplayOutcome } from '@replays/domain/value-objects/replay-outcome.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const SEARCH = partial<Search>({
  id: SearchId.of('search_1'),
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
  aim: PatternAim.of({
    code: 'code',
    shows: 'The run calls bash',
    gate: 'yes',
    tasks: [TaskId.of('task_1')],
    runs: [],
  }),
});

const ran = (...runs: readonly (string | null)[]) =>
  partial<ReplayOutcome>({
    entries: runs.map((run, at) => ({
      ...partial<ReplayOutcome['entries'][number]>({}),
      run: run === null ? null : RunId.of(run),
      taskId: TaskId.of(`task_${at + 1}`),
      hasEnded: true,
      measures: partial<
        NonNullable<ReplayOutcome['entries'][number]['measures']>
      >({ steps: 3 }),
    })),
  });

describe('replay runs scored on a pattern signal', () => {
  it('keeps the runs that showed the pattern or did not, and leaves out runs that told nothing or never ran', async () => {
    const signalled = new SignalledReplays(
      {
        scored: async () =>
          new Map([
            ['run_1', 'shown'],
            ['run_2', 'clear'],
            ['run_3', 'unread'],
          ]),
      },
      QUIET,
    );

    expect(
      await signalled.of(SEARCH, ran('run_1', 'run_2', 'run_3', null)),
    ).toEqual([
      { taskId: TaskId.of('task_1'), shown: true },
      { taskId: TaskId.of('task_2'), shown: false },
    ]);
  });

  it('asks for a candidate’s runs with the live config’s runs of the same task to compare them with, and for the seed’s with none (R11-P1-66)', async () => {
    const asked: unknown[] = [];
    const signalled = new SignalledReplays(
      {
        scored: async (request) => {
          asked.push(request.runs);
          return new Map();
        },
      },
      QUIET,
    );

    await signalled.of(SEARCH, ran('seed_1', 'seed_2'));
    await signalled.of(
      SEARCH,
      ran('candidate_1', 'candidate_2', 'candidate_3'),
      ran('seed_1', 'seed_2'),
    );

    expect(asked).toEqual([
      [
        { runId: 'seed_1', taskId: 'task_1' },
        { runId: 'seed_2', taskId: 'task_2' },
      ],
      [
        { runId: 'candidate_1', taskId: 'task_1', against: ['seed_1'] },
        { runId: 'candidate_2', taskId: 'task_2', against: ['seed_2'] },
        { runId: 'candidate_3', taskId: 'task_3', against: [] },
      ],
    ]);
  });

  it('leaves out runs whose agent never started, on the signal and on a judged claim alike, so they count neither way (R9)', async () => {
    const asked: string[][] = [];
    const signalled = new SignalledReplays(
      {
        scored: async (request) => {
          asked.push(request.runs.map((each) => each.runId));
          return new Map([
            ['run_1', 'shown'],
            ['run_2', 'clear'],
          ]);
        },
      },
      QUIET,
    );
    const steps = [3, 0, null];
    const outcome = partial<ReplayOutcome>({
      entries: steps.map((taken, at) => ({
        ...partial<ReplayOutcome['entries'][number]>({}),
        run: RunId.of(`run_${at + 1}`),
        taskId: TaskId.of(`task_${at + 1}`),
        hasEnded: true,
        claimShown: false,
        measures:
          taken === null
            ? null
            : partial<
                NonNullable<ReplayOutcome['entries'][number]['measures']>
              >({ steps: taken }),
      })),
    });

    expect(await signalled.of(SEARCH, outcome)).toEqual([
      { taskId: TaskId.of('task_1'), shown: true },
    ]);
    expect(asked).toEqual([['run_1']]);
    expect(
      await signalled.of(
        partial<Search>({
          ...SEARCH,
          aim: PatternAim.of({
            code: 'code',
            shows: 'A judge finds the run makes the mistake',
            gate: 'conditional',
            tasks: [TaskId.of('task_1')],
            runs: [],
            claim: 'The run does the work without the mistake.',
          }),
        }),
        outcome,
      ),
    ).toEqual([{ taskId: TaskId.of('task_1'), shown: false }]);
  });

  it('answers null when the signal could not be read, so the search tries again later', async () => {
    const signalled = new SignalledReplays(
      {
        scored: async () => {
          throw new Error('maintenance is down');
        },
      },
      QUIET,
    );

    expect(await signalled.of(SEARCH, ran('run_1'))).toBeNull();
  });

  it('reads a search aimed at a judged claim from the judge’s marks on its runs, without asking for the signal', async () => {
    const asked: string[] = [];
    const signalled = new SignalledReplays(
      {
        scored: async (request) => {
          asked.push(request.code);
          return new Map();
        },
      },
      QUIET,
    );
    const claimed = (proof: 'replay' | 'canary') =>
      partial<Search>({
        ...SEARCH,
        aim: PatternAim.of({
          code: 'code',
          shows: 'A judge finds the run makes the mistake',
          gate: 'conditional',
          tasks: [TaskId.of('task_1')],
          runs: [],
          proof,
          claim: 'The run does the work without the mistake.',
        }),
      });
    const marked = partial<ReplayOutcome>({
      entries: [true, false, null].map((claimShown, at) => ({
        ...partial<ReplayOutcome['entries'][number]>({}),
        run: RunId.of(`run_${at + 1}`),
        taskId: TaskId.of(`task_${at + 1}`),
        hasEnded: true,
        claimShown,
        measures: partial<
          NonNullable<ReplayOutcome['entries'][number]['measures']>
        >({ steps: 3 }),
      })),
    });

    expect(await signalled.of(claimed('replay'), marked)).toEqual([
      { taskId: TaskId.of('task_1'), shown: true },
      { taskId: TaskId.of('task_2'), shown: false },
    ]);
    expect(asked).toEqual([]);

    await signalled.of(claimed('canary'), marked);

    expect(asked).toEqual(['code']);
  });
});

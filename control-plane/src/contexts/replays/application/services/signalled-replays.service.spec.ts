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
});

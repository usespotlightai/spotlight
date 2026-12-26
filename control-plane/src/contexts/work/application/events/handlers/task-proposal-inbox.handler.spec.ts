import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { TaskProposalInbox } from '@work/application/events/handlers/task-proposal-inbox.handler';
import type { InboxRequestsPort } from '@work/application/ports/inbox-requests.port';
import { TaskProposalSet } from '@work/domain/aggregates/task-proposal-set.aggregate';
import { TaskProposalBecameTask } from '@work/domain/events/task-proposal-became-task.event';
import { TaskProposedByRun } from '@work/domain/events/task-proposed-by-run.event';
import type { TaskProposalSetRepository } from '@work/domain/repositories/task-proposal-set.repository';
import { ProposalPlacement } from '@work/domain/value-objects/proposal-placement.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { describe, expect, it, vi } from 'vitest';

const TASK = TaskId.of('task_plan');
const WORKSPACE = WorkspaceId.of('ws_1');
const RUN = RunId.of('run_1');
const NOW = new Date('2026-11-28T10:00:00Z');
const ABOUT = { taskId: TASK, form: 'task-proposals', about: 'run_1' };

const proposing = (titles: readonly string[]): TaskProposalSet =>
  titles.reduce(
    (set, title) =>
      set.propose({
        by: { id: TASK, currentRunId: RUN },
        runId: RUN,
        placement: ProposalPlacement.of({
          lineId: LineId.of('line_1'),
          stationId: StationId.of('station_1'),
        }),
        title: TaskTitle.of(title),
        description: null,
        base: null,
        at: NOW,
      }),
    TaskProposalSet.start({ taskId: TASK, workspaceId: WORKSPACE }),
  );

const inbox = (set: TaskProposalSet | null) => {
  const port = {
    askAgain: vi.fn(async () => undefined),
    settle: vi.fn(async () => undefined),
  };

  return {
    port,
    handler: new TaskProposalInbox(
      partial<InboxRequestsPort>(port),
      partial<TaskProposalSetRepository>({ findLocked: async () => set }),
      { inTransaction: <T>(work: () => Promise<T>) => work() },
    ),
  };
};

describe('TaskProposalInbox', () => {
  it('asks a person about each open proposal of the run, without blocking it', async () => {
    const { handler, port } = inbox(proposing(['Back off', 'Log']));

    await handler.on(new TaskProposedByRun(TASK, WORKSPACE, RUN, 2));

    expect(port.askAgain).toHaveBeenCalledWith({
      ...ABOUT,
      asks: 2,
      newestAt: NOW,
    });
    expect(port.settle).not.toHaveBeenCalled();
  });

  it('counts what is open now, not what was open when a late event was raised', async () => {
    const { handler, port } = inbox(
      proposing(['Back off', 'Log']).dismiss(1, NOW),
    );

    await handler.on(new TaskProposedByRun(TASK, WORKSPACE, RUN, 2));

    expect(port.askAgain).toHaveBeenCalledWith({
      ...ABOUT,
      asks: 1,
      newestAt: NOW,
    });
  });

  it('settles the request when an older event arrives after every proposal was decided', async () => {
    const { handler, port } = inbox(proposing(['Back off']).dismiss(1, NOW));

    await handler.on(new TaskProposedByRun(TASK, WORKSPACE, RUN, 1));

    expect(port.askAgain).not.toHaveBeenCalled();
    expect(port.settle).toHaveBeenCalledWith(ABOUT);
  });

  it('settles the request once the proposals are gone', async () => {
    const { handler, port } = inbox(null);

    await handler.on(
      new TaskProposalBecameTask(TASK, WORKSPACE, RUN, 1, TaskId.of('task_9')),
    );

    expect(port.askAgain).not.toHaveBeenCalled();
    expect(port.settle).toHaveBeenCalledWith(ABOUT);
  });
});

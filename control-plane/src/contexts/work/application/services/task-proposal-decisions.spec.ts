import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { LineName } from '@shared-kernel/domain/value-objects/line-name.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import {
  AcceptTaskProposalCommand,
  DismissTaskProposalCommand,
  RestoreTaskProposalCommand,
} from '@work/application/commands/decide-task-proposal.command';
import { AcceptTaskProposalHandler } from '@work/application/commands/handlers/accept-task-proposal.handler';
import { DismissTaskProposalHandler } from '@work/application/commands/handlers/dismiss-task-proposal.handler';
import { RestoreTaskProposalHandler } from '@work/application/commands/handlers/restore-task-proposal.handler';
import type {
  TaskLookupReaderPort,
  TaskLookupReading,
} from '@work/application/ports/task-lookup-reader.port';
import { TaskProposalDecisions } from '@work/application/services/task-proposal-decisions';
import { workAccessSeeing } from '@work/application/services/work-access.fake-spec';
import { TaskProposalSet } from '@work/domain/aggregates/task-proposal-set.aggregate';
import { ProposalAccepted } from '@work/domain/events/proposal-accepted.event';
import { InvalidTaskProposalError } from '@work/domain/exceptions/invalid-task-proposal.error';
import { TaskProposalVersionConflictError } from '@work/domain/exceptions/task-proposal-version-conflict.error';
import { TeamMembershipRequiredError } from '@work/domain/exceptions/team-membership-required.error';
import { UnknownTaskError } from '@work/domain/exceptions/unknown-task.error';
import type { TaskProposalSetRepository } from '@work/domain/repositories/task-proposal-set.repository';
import {
  lineMapOf,
  stationOf,
} from '@work/domain/value-objects/line-map.fake-spec';
import { ProposalPlacement } from '@work/domain/value-objects/proposal-placement.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-11-28T10:00:00Z');
const TEAM = TeamId.of('team_1');
const TASK = TaskId.of('task_plan');
const RUN = RunId.of('run_1');
const LEON = UserId.of('user_1');
const transaction: TransactionPort = { inTransaction: async (work) => work() };

const LINE = lineMapOf({
  id: LineId.of('line_1'),
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TEAM,
  key: LineKey.of('delivery'),
  name: LineName.of('Delivery'),
  stations: [
    stationOf({
      id: StationId.of('station_1'),
      key: StationKey.of('backlog'),
      name: StationName.of('Backlog'),
      position: 0,
      color: '#a3a8b0',
      kind: 'backlog',
    }),
    stationOf({
      id: StationId.of('station_2'),
      key: StationKey.of('completed'),
      name: StationName.of('Completed'),
      position: 1,
      color: '#a3a8b0',
      kind: 'completed',
    }),
  ],
});

const PROPOSING = partial<TaskLookupReading>({
  id: TASK,
  workspaceId: WorkspaceId.of('ws_1'),
  stationId: StationId.of('station_1'),
  currentRunId: RUN,
});

const proposed = () => {
  const set = TaskProposalSet.start({
    taskId: TASK,
    workspaceId: WorkspaceId.of('ws_1'),
  }).propose({
    by: { id: TASK, currentRunId: RUN },
    runId: RUN,
    placement: ProposalPlacement.of({
      lineId: LineId.of('line_1'),
      stationId: StationId.of('station_1'),
    }),
    title: TaskTitle.of('Back off exponentially'),
    description: null,
    base: null,
    at: NOW,
  });
  set.pullEvents();

  return set;
};

interface Deciding {
  readonly task?: TaskLookupReading | null;
  readonly set?: TaskProposalSet | null;
  readonly sees?: boolean;
  readonly acts?: boolean;
}

const deciding = ({
  task = PROPOSING,
  set = proposed(),
  sees = true,
  acts = true,
}: Deciding = {}) => {
  const save = vi.fn(async (_saved: TaskProposalSet) => undefined);
  const decisions = new TaskProposalDecisions(
    partial<TaskProposalSetRepository>({ find: async () => set, save }),
    partial<TaskLookupReaderPort>({ find: async () => task }),
    { findByStation: async () => LINE },
    workAccessSeeing(() => sees, { onTeam: () => acts }),
    transaction,
    { now: () => NOW, sleep: async () => {} },
  );

  return { decisions, save };
};

describe('deciding on a proposal of a task', () => {
  it('accepts the proposal for whoever decided, asking for its task', async () => {
    const { decisions, save } = deciding();

    await new AcceptTaskProposalHandler(decisions).execute(
      new AcceptTaskProposalCommand(TEAM.value, TASK.value, 1, LEON.value),
    );

    const saved = firstOf(save.mock.calls)?.[0];
    expect(saved?.entryOf(1).proposal.state).toBe('accepted');
    expect(
      saved?.pullEvents().find((each) => each instanceof ProposalAccepted)
        ?.acceptedBy,
    ).toEqual(LEON);
  });

  it('dismisses the proposal and opens it again', async () => {
    const dismissing = deciding();

    await new DismissTaskProposalHandler(dismissing.decisions).execute(
      new DismissTaskProposalCommand(TEAM.value, TASK.value, 1, LEON.value),
    );

    const dismissed = firstOf(dismissing.save.mock.calls)?.[0] ?? null;
    expect(dismissed?.entryOf(1).proposal.state).toBe('dismissed');

    const restoring = deciding({ set: dismissed });

    await new RestoreTaskProposalHandler(restoring.decisions).execute(
      new RestoreTaskProposalCommand(TEAM.value, TASK.value, 1, LEON.value),
    );

    expect(
      firstOf(restoring.save.mock.calls)?.[0].entryOf(1).proposal.isOpen,
    ).toBe(true);
  });

  it('decides once more on the proposals as they now are when another change came first', async () => {
    const stale = proposed();
    const fresh = proposed();
    const find = vi
      .fn<() => Promise<TaskProposalSet | null>>()
      .mockResolvedValueOnce(stale)
      .mockResolvedValueOnce(fresh);
    const save = vi
      .fn(async (_saved: TaskProposalSet) => undefined)
      .mockRejectedValueOnce(new TaskProposalVersionConflictError(TASK.value));
    const decisions = new TaskProposalDecisions(
      partial<TaskProposalSetRepository>({ find, save }),
      partial<TaskLookupReaderPort>({ find: async () => PROPOSING }),
      { findByStation: async () => LINE },
      workAccessSeeing(() => true, { onTeam: () => true }),
      transaction,
      { now: () => NOW, sleep: async () => {} },
    );

    await new DismissTaskProposalHandler(decisions).execute(
      new DismissTaskProposalCommand(TEAM.value, TASK.value, 1, LEON.value),
    );

    expect(find).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[1]?.[0].entryOf(1).proposal.state).toBe('dismissed');
  });

  it('gives up when the proposals change again while deciding once more', async () => {
    const { decisions, save } = deciding();
    save.mockRejectedValue(new TaskProposalVersionConflictError(TASK.value));

    await expect(
      decisions.decide(
        {
          teamId: TEAM.value,
          taskId: TASK.value,
          number: 1,
          userId: LEON.value,
        },
        (set) => set.dismiss(1, NOW),
      ),
    ).rejects.toThrow(TaskProposalVersionConflictError);
    expect(save).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['a task that is gone', { task: null }],
    ['a team the person does not see', { sees: false }],
  ])('knows no task on %s', async (_, over) => {
    const { decisions, save } = deciding(over);

    await expect(
      decisions.decide(
        {
          teamId: TEAM.value,
          taskId: TASK.value,
          number: 1,
          userId: LEON.value,
        },
        (set, { by, at }) => set.accept(1, by, at),
      ),
    ).rejects.toThrow(UnknownTaskError);
    expect(save).not.toHaveBeenCalled();
  });

  it('knows no task of another team', async () => {
    const { decisions, save } = deciding();

    await expect(
      decisions.decide(
        {
          teamId: 'team_other',
          taskId: TASK.value,
          number: 1,
          userId: LEON.value,
        },
        (set, { by, at }) => set.accept(1, by, at),
      ),
    ).rejects.toThrow(UnknownTaskError);
    expect(save).not.toHaveBeenCalled();
  });

  it('lets only someone who acts on tasks decide', async () => {
    const { decisions, save } = deciding({ acts: false });

    await expect(
      decisions.decide(
        {
          teamId: TEAM.value,
          taskId: TASK.value,
          number: 1,
          userId: LEON.value,
        },
        (set, { by, at }) => set.accept(1, by, at),
      ),
    ).rejects.toThrow(TeamMembershipRequiredError);
    expect(save).not.toHaveBeenCalled();
  });

  it('decides on no proposal the task does not have', async () => {
    const { decisions, save } = deciding({ set: null });

    await expect(
      decisions.decide(
        {
          teamId: TEAM.value,
          taskId: TASK.value,
          number: 1,
          userId: LEON.value,
        },
        (set, { by, at }) => set.accept(1, by, at),
      ),
    ).rejects.toThrow(InvalidTaskProposalError);
    expect(save).not.toHaveBeenCalled();
  });
});

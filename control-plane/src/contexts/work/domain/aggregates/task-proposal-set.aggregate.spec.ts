import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { TaskProposalSet } from '@work/domain/aggregates/task-proposal-set.aggregate';
import { ProposalAccepted } from '@work/domain/events/proposal-accepted.event';
import { TaskProposalAcceptanceFailed } from '@work/domain/events/task-proposal-acceptance-failed.event';
import { TaskProposalBecameTask } from '@work/domain/events/task-proposal-became-task.event';
import { TaskProposalDismissed } from '@work/domain/events/task-proposal-dismissed.event';
import { TaskProposalRestored } from '@work/domain/events/task-proposal-restored.event';
import { TaskProposalsReplaced } from '@work/domain/events/task-proposals-replaced.event';
import { TaskProposedByRun } from '@work/domain/events/task-proposed-by-run.event';
import { InvalidTaskProposalError } from '@work/domain/exceptions/invalid-task-proposal.error';
import { ProposalOrigin } from '@work/domain/value-objects/proposal-origin.vo';
import { ProposalPlacement } from '@work/domain/value-objects/proposal-placement.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { describe, expect, it } from 'vitest';

const TASK = TaskId.of('task_plan');
const WORKSPACE = WorkspaceId.of('ws_1');
const RUN = RunId.of('run_1');
const NEXT_RUN = RunId.of('run_2');
const PERSON = UserId.of('user_1');
const NOW = new Date('2026-11-28T10:00:00Z');
const PLACEMENT = ProposalPlacement.of({
  lineId: LineId.of('line_1'),
  stationId: StationId.of('station_1'),
});

const working = (runId: RunId | null = RUN) => ({
  id: TASK,
  currentRunId: runId,
});

const proposed = (
  set: TaskProposalSet,
  title: string,
  more: {
    runId?: RunId;
    replaces?: readonly number[];
    blockedBy?: readonly number[];
    blockedByTasks?: readonly TaskId[];
    at?: Date;
  } = {},
): TaskProposalSet => {
  const runId = more.runId ?? RUN;

  return set.propose({
    by: working(runId),
    runId,
    placement: PLACEMENT,
    title: TaskTitle.of(title),
    description: null,
    base: null,
    replaces: more.replaces,
    blockedBy: more.blockedBy,
    blockedByTasks: more.blockedByTasks,
    at: more.at ?? NOW,
  });
};

const fresh = () =>
  TaskProposalSet.start({ taskId: TASK, workspaceId: WORKSPACE });

describe('TaskProposalSet', () => {
  it('numbers the proposals of a task from 1, across its runs', () => {
    const set = proposed(proposed(fresh(), 'Back off'), 'Log retries', {
      runId: NEXT_RUN,
    });

    expect(set.proposals.map((each) => each.number)).toEqual([1, 2]);
    expect(set.entryOf(2).runId.equals(NEXT_RUN)).toBe(true);
    expect(set.nextNumber).toBe(3);
  });

  it('takes proposals only from the run that works the task now', () => {
    expect(() =>
      fresh().propose({
        by: working(NEXT_RUN),
        runId: RUN,
        placement: PLACEMENT,
        title: TaskTitle.of('Back off'),
        description: null,
        base: null,
        at: NOW,
      }),
    ).toThrow(InvalidTaskProposalError);
    expect(() =>
      fresh().propose({
        by: { id: TaskId.of('task_other'), currentRunId: RUN },
        runId: RUN,
        placement: PLACEMENT,
        title: TaskTitle.of('Back off'),
        description: null,
        base: null,
        at: NOW,
      }),
    ).toThrow(InvalidTaskProposalError);
    expect(() => fresh().numberFor(working(null), RUN)).toThrow(
      InvalidTaskProposalError,
    );
  });

  it('tells each change, and how many proposals of the run are open after it', () => {
    const set = proposed(proposed(fresh(), 'Back off'), 'Log retries');

    expect(set.openOf(RUN)).toBe(2);
    expect(set.pullEvents()).toEqual([
      new TaskProposedByRun(TASK, WORKSPACE, RUN, 1),
      new TaskProposedByRun(TASK, WORKSPACE, RUN, 2),
    ]);

    const dismissed = set.dismiss(1, NOW);
    expect(dismissed.openOf(RUN)).toBe(1);
    expect(dismissed.pullEvents()).toEqual([
      new TaskProposalDismissed(TASK, WORKSPACE, RUN, 1),
    ]);

    const restored = dismissed.restore(1);
    expect(restored.openOf(RUN)).toBe(2);
    expect(restored.openOf(NEXT_RUN)).toBe(0);
    expect(restored.pullEvents()).toEqual([
      new TaskProposalRestored(TASK, WORKSPACE, RUN, 1),
    ]);
  });

  it('knows when the run made its newest proposal that is still open', () => {
    const later = new Date(NOW.getTime() + 60_000);
    const set = proposed(proposed(fresh(), 'Back off'), 'Log', { at: later });

    expect(set.newestOpenOf(RUN)).toEqual(later);
    expect(set.dismiss(2, later).newestOpenOf(RUN)).toEqual(NOW);
    expect(set.dismiss(2, later).restore(2).newestOpenOf(RUN)).toEqual(later);
    expect(set.newestOpenOf(NEXT_RUN)).toBeNull();
  });

  it('goes by the time of the newest proposal, not by their order, as each server has its own clock', () => {
    const later = new Date(NOW.getTime() + 1_000);
    const set = proposed(proposed(fresh(), 'Back off', { at: later }), 'Log');

    expect(set.newestOpenOf(RUN)).toEqual(later);
  });

  it('replaces open proposals and tells each run whose proposals it replaced', () => {
    const set = proposed(
      proposed(proposed(fresh(), 'Back off'), 'Log', { runId: NEXT_RUN }),
      'Back off and log',
      { runId: NEXT_RUN, replaces: [1, 2, 2] },
    );

    expect(set.entryOf(1).proposal.state).toBe('replaced');
    expect(set.entryOf(2).proposal.state).toBe('replaced');
    expect(set.entryOf(1).proposal.replacedBy?.value).toBe(set.entries.length);
    expect(set.openOf(RUN)).toBe(0);
    expect(set.openOf(NEXT_RUN)).toBe(1);
    expect(set.pullEvents().slice(2)).toEqual([
      new TaskProposalsReplaced(TASK, WORKSPACE, RUN, [1]),
      new TaskProposalsReplaced(TASK, WORKSPACE, NEXT_RUN, [2]),
      new TaskProposedByRun(TASK, WORKSPACE, NEXT_RUN, 3),
    ]);
  });

  it('waits only for earlier proposals that still stand', () => {
    const set = proposed(fresh(), 'Back off');

    expect(
      proposed(set, 'Log', { blockedBy: [1] }).entryOf(2).proposal.blockedBy,
    ).toHaveLength(1);
    expect(() => proposed(set, 'Log', { blockedBy: [2] })).toThrow(
      InvalidTaskProposalError,
    );
    expect(() =>
      proposed(set.dismiss(1, NOW), 'Log', { blockedBy: [1] }),
    ).toThrow(InvalidTaskProposalError);
  });

  it('asks for the task of a proposal once a person accepts it, with its origin on the task', () => {
    const accepted = proposed(fresh(), 'Back off', {
      blockedByTasks: [TASK],
    }).accept(1, PERSON, NOW);
    const event = accepted
      .pullEvents()
      .find((each) => each instanceof ProposalAccepted);

    expect(accepted.entryOf(1).proposal.state).toBe('accepted');
    expect(
      event?.origin.equals(ProposalOrigin.byTask({ taskId: TASK, number: 1 })),
    ).toBe(true);
    expect(event?.blockedBy).toEqual([TASK]);
    expect(event?.acceptedBy).toEqual(PERSON);
  });

  it('accepts a proposal once', () => {
    const accepted = proposed(fresh(), 'Back off').accept(1, PERSON, NOW);

    expect(() => accepted.accept(1, PERSON, NOW)).toThrow(
      InvalidTaskProposalError,
    );
    expect(() => accepted.dismiss(1, NOW)).toThrow(InvalidTaskProposalError);
  });

  it('accepts a proposal that waits for another only once that one is a task', () => {
    const set = proposed(proposed(fresh(), 'Back off'), 'Log', {
      blockedBy: [1],
    });

    expect(() => set.accept(2, PERSON, NOW)).toThrow(InvalidTaskProposalError);

    const created = set
      .accept(1, PERSON, NOW)
      .proposalBecame(1, TaskId.of('task_backoff'), NOW)
      .accept(2, PERSON, NOW);

    expect(
      created
        .pullEvents()
        .find(
          (each): each is ProposalAccepted =>
            each instanceof ProposalAccepted && each.title.value === 'Log',
        )?.blockedBy,
    ).toEqual([TaskId.of('task_backoff')]);
  });

  it('drops a blocker that a person dismissed before accepting', () => {
    const accepted = proposed(proposed(fresh(), 'Back off'), 'Log', {
      blockedBy: [1],
    })
      .dismiss(1, NOW)
      .accept(2, PERSON, NOW);

    expect(
      accepted.pullEvents().find((each) => each instanceof ProposalAccepted)
        ?.blockedBy,
    ).toEqual([]);
  });

  it('records the task a proposal became once, and names the run', () => {
    const accepted = proposed(fresh(), 'Back off').accept(1, PERSON, NOW);
    accepted.pullEvents();
    const became = accepted.proposalBecame(1, TaskId.of('task_new'), NOW);

    expect(became.entryOf(1).proposal.taskId?.value).toBe('task_new');
    expect(became.pullEvents()).toEqual([
      new TaskProposalBecameTask(
        TASK,
        WORKSPACE,
        RUN,
        1,
        TaskId.of('task_new'),
      ),
    ]);
    expect(became.proposalBecame(1, TaskId.of('task_new'), NOW)).toBe(became);
    expect(() =>
      became.proposalBecame(1, TaskId.of('task_other'), NOW),
    ).toThrow(InvalidTaskProposalError);
  });

  it('opens an accepted proposal again when its task cannot be created', () => {
    const accepted = proposed(fresh(), 'Back off').accept(1, PERSON, NOW);
    accepted.pullEvents();
    const failed = accepted.recordAcceptanceFailure(1);

    expect(failed.entryOf(1).proposal.isOpen).toBe(true);
    expect(failed.pullEvents()).toEqual([
      new TaskProposalAcceptanceFailed(TASK, WORKSPACE, RUN, 1),
    ]);
  });

  it('records an acceptance failure once, and only for an accepted proposal', () => {
    const failed = proposed(fresh(), 'Back off')
      .accept(1, PERSON, NOW)
      .recordAcceptanceFailure(1);

    expect(failed.recordAcceptanceFailure(1)).toBe(failed);
  });

  it('knows no proposal it does not have', () => {
    expect(() => fresh().accept(1, PERSON, NOW)).toThrow(
      InvalidTaskProposalError,
    );
  });

  it('rehydrates only proposals numbered without a gap', () => {
    const set = proposed(proposed(fresh(), 'Back off'), 'Log');

    expect(() =>
      TaskProposalSet.rehydrate({
        taskId: TASK,
        workspaceId: WORKSPACE,
        entries: set.entries.slice(1),
        version: 1,
      }),
    ).toThrow(InconsistentStateError);
  });
});

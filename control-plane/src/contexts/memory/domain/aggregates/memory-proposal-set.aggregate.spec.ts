import { MemoryProposalSet } from '@memory/domain/aggregates/memory-proposal-set.aggregate';
import { MemoryProposal } from '@memory/domain/entities/memory-proposal.entity';
import { MemoryInHeldPullRequestError } from '@memory/domain/exceptions/memory-in-held-pull-request.error';
import { MemoryBody } from '@memory/domain/value-objects/memory-body';
import { MemoryName } from '@memory/domain/value-objects/memory-name.vo';
import { MemoryProposalId } from '@memory/domain/value-objects/memory-proposal-id.vo';
import { MemoryProposalSetId } from '@memory/domain/value-objects/memory-proposal-set-id.vo';
import { MemoryProvenance } from '@memory/domain/value-objects/memory-provenance.vo';
import { MemoryPullRequests } from '@memory/domain/value-objects/memory-pull-request.vo';
import { MemoryScope } from '@memory/domain/value-objects/memory-scope.vo';
import { MemorySetId } from '@memory/domain/value-objects/memory-set-id.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const TASK = TaskId.of('task_1');
const RUN = RunId.of('run_1');
const HANDBOOK = Repository.of('acme/handbook');
const AT = new Date('2026-12-10T09:00:00Z');
const FIRST = PullRequestUrl.of('https://github.com/acme/handbook/pull/1');

const proposalOf = (id: string) =>
  MemoryProposal.remembering({
    id: MemoryProposalId.of(id),
    body: MemoryBody.of(`Remember ${id}.`),
    scope: MemoryScope.of({ teamId: TeamId.of('team_1') }),
    provenance: MemoryProvenance.of({
      taskId: TASK,
      runId: RUN,
      steps: [1],
      notes: [],
    }),
    recordedAt: AT,
  });

const stored = (set: MemoryProposalSet): MemoryProposalSet =>
  MemoryProposalSet.rehydrate({
    id: set.id,
    taskId: set.taskId,
    workspaceId: set.workspaceId,
    proposals: set.proposals,
    pullRequests: set.pullRequests,
    job: set.job,
    version: set.version + 1,
    discarded: set.isDiscarded,
    failures: set.failures,
  });

const waiting = (...ids: string[]) =>
  stored(
    ids.reduce(
      (set, id) => set.remember(proposalOf(id)),
      MemoryProposalSet.create({
        id: MemoryProposalSetId.of('proposals_1'),
        taskId: TASK,
        workspaceId: WorkspaceId.of('workspace_1'),
      }),
    ),
  );

const openedIn = (
  set: MemoryProposalSet,
  ids: readonly string[],
  number = 1,
): MemoryProposalSet =>
  stored(
    set.drafted({
      ...NOTHING,
      opened: [
        { pullRequest: pullRequestOf(number), written: writtenOf(...ids) },
      ],
    }),
  );

const NOTHING = {
  opened: [],
  found: [],
  held: [],
  emptied: [],
  failed: [],
  at: AT,
};

const pullRequestOf = (number: number) => ({
  repository: HANDBOOK,
  branch:
    number === 1
      ? 'spotlight/memory-task_1'
      : `spotlight/memory-task_1-${number}`,
  number,
  url: PullRequestUrl.of(`https://github.com/acme/handbook/pull/${number}`),
});

const writtenOf = (...ids: string[]) =>
  ids.map((id) => ({
    proposal: MemoryProposalId.of(id),
    setId: MemorySetId.of('set_1'),
    name: MemoryName.of(id.replace('_', '-')),
  }));

const statesOf = (set: MemoryProposalSet) =>
  set.proposals.map((each) => [each.id.value, each.state]);

describe('a task’s memory proposal set', () => {
  it('sends a proposal its redrafted pull request no longer holds back to wait, so a merge or close of that pull request leaves it alone', () => {
    const opened = openedIn(waiting('proposal_1', 'proposal_2'), [
      'proposal_1',
      'proposal_2',
    ]);
    const redrafted = stored(opened.remember(proposalOf('proposal_3'))).drafted(
      {
        ...NOTHING,
        opened: [
          { pullRequest: pullRequestOf(1), written: writtenOf('proposal_1') },
        ],
      },
    );

    expect(statesOf(redrafted)).toEqual([
      ['proposal_1', 'opened'],
      ['proposal_2', 'proposed'],
      ['proposal_3', 'proposed'],
    ]);
    expect(
      statesOf(
        stored(redrafted).pullRequestSettled({
          url: FIRST,
          merged: false,
          at: AT,
        }),
      ),
    ).toEqual([
      ['proposal_1', 'closed'],
      ['proposal_2', 'proposed'],
      ['proposal_3', 'proposed'],
    ]);
  });

  it('marks a pull request left with nothing closing and waits to close it, then rejects nothing when the close comes back', () => {
    const opened = openedIn(waiting('proposal_1'), ['proposal_1']);
    const emptied = stored(opened).drafted({
      ...NOTHING,
      emptied: [HANDBOOK],
    });

    expect(emptied.pullRequests.closing.map((each) => each.number)).toEqual([
      1,
    ]);
    expect(emptied.hasPendingJob).toBe(true);
    expect(statesOf(emptied)).toEqual([['proposal_1', 'opened']]);

    const closed = stored(emptied).pullRequestSettled({
      url: FIRST,
      merged: false,
      at: AT,
    });

    expect(closed.pullRequests.current).toEqual([]);
    expect(statesOf(closed)).toEqual([['proposal_1', 'proposed']]);
  });

  it('keeps what a pull request marked closing holds opened in it once a person turns out to have pushed to it, so a reject of it is refused', () => {
    const opened = openedIn(waiting('proposal_1'), ['proposal_1']);
    const kept = stored(
      stored(
        opened.drafted({ ...NOTHING, emptied: [HANDBOOK] }),
      ).pullRequestHeld(FIRST),
    );

    expect(
      kept.pullRequests.open.map((each) => [each.number, each.held]),
    ).toEqual([[1, true]]);
    expect(statesOf(kept)).toEqual([['proposal_1', 'opened']]);
    expect(() =>
      kept.reject({
        runId: RUN,
        id: MemoryProposalId.of('proposal_1'),
        by: UserId.of('user_1'),
        at: AT,
      }),
    ).toThrow(MemoryInHeldPullRequestError);
  });

  it('keeps a settled pull request, so a late merge of it still settles nothing twice and a new one takes a new branch', () => {
    const merged = stored(
      openedIn(waiting('proposal_1'), ['proposal_1']).pullRequestSettled({
        url: FIRST,
        merged: true,
        at: AT,
      }),
    );

    expect(statesOf(merged)).toEqual([['proposal_1', 'merged']]);
    expect(merged.pullRequests.holds(FIRST)).toBe(true);
    expect(
      merged.pullRequestSettled({ url: FIRST, merged: true, at: AT }),
    ).toEqual(merged);
    expect(
      merged.pullRequests.branchFor(HANDBOOK, 'spotlight/memory-task_1'),
    ).toBe('spotlight/memory-task_1-2');
  });

  it('closes what waits once its task is deleted, and keeps a job to close what a drafting running now opens before it goes', () => {
    const discarded = waiting('proposal_1').discard(AT);

    expect(statesOf(discarded)).toEqual([['proposal_1', 'closed']]);
    expect(discarded.isDeleted).toBe(false);
    expect(discarded.hasPendingJob).toBe(true);
    expect(discarded.closedOut().isDeleted).toBe(true);
  });

  it('records what it wrote in one repository when another fails, and drafts again later', () => {
    const drafted = waiting('proposal_1', 'proposal_2').drafted({
      ...NOTHING,
      opened: [
        { pullRequest: pullRequestOf(1), written: writtenOf('proposal_1') },
      ],
      failed: [
        {
          repository: Repository.of('acme/api'),
          reason: 'Repository was archived',
        },
      ],
    });

    expect(statesOf(drafted)).toEqual([
      ['proposal_1', 'opened'],
      ['proposal_2', 'proposed'],
    ]);
    expect(drafted.pullRequests.open.map((each) => each.number)).toEqual([1]);
    expect(drafted.job?.nextAttemptAt).toEqual(new Date(AT.getTime() + 30_000));
    expect(drafted.failures.map((each) => each.repository.value)).toEqual([
      'acme/api',
    ]);
  });

  it('settles what it wrote into a pull request it found merged or closed before it recorded it', () => {
    const found = waiting('proposal_1', 'proposal_2').drafted({
      ...NOTHING,
      found: [
        {
          pullRequest: pullRequestOf(1),
          written: writtenOf('proposal_1', 'proposal_2'),
          merged: false,
        },
      ],
    });

    expect(statesOf(found)).toEqual([
      ['proposal_1', 'closed'],
      ['proposal_2', 'closed'],
    ]);
    expect(found.pullRequests.holds(FIRST)).toBe(true);
    expect(found.pullRequests.current).toEqual([]);
    expect(found.hasPendingJob).toBe(false);
  });

  it('refuses to reject a proposal in a pull request a person pushed to, which Spotlight no longer changes', () => {
    const opened = openedIn(waiting('proposal_1'), ['proposal_1']);
    const held = stored(
      stored(opened.remember(proposalOf('proposal_2'))).drafted({
        ...NOTHING,
        held: [pullRequestOf(1)],
      }),
    );

    expect(held.pullRequests.isHeld(HANDBOOK)).toBe(true);
    expect(statesOf(held)).toEqual([
      ['proposal_1', 'opened'],
      ['proposal_2', 'proposed'],
    ]);
    expect(() =>
      held.reject({
        runId: RUN,
        id: MemoryProposalId.of('proposal_1'),
        by: UserId.of('user_1'),
        at: AT,
      }),
    ).toThrow(
      'Remove the memory from the pull request by hand, or close the pull request.',
    );
    expect(
      statesOf(
        held.reject({
          runId: RUN,
          id: MemoryProposalId.of('proposal_2'),
          by: UserId.of('user_1'),
          at: AT,
        }),
      ),
    ).toEqual([
      ['proposal_1', 'opened'],
      ['proposal_2', 'closed'],
    ]);
  });

  it('closes its open pull requests before it goes once its task is deleted, and takes no new proposal meanwhile', () => {
    const discarded = stored(
      openedIn(waiting('proposal_1'), ['proposal_1']).discard(AT),
    );

    expect(discarded.isDeleted).toBe(false);
    expect(discarded.hasPendingJob).toBe(true);
    expect(discarded.pullRequests.closing.map((each) => each.url)).toEqual([
      FIRST,
    ]);
    expect(() => discarded.remember(proposalOf('proposal_2'))).toThrow(
      'takes in nothing once its task is deleted',
    );
    expect(() => discarded.closedOut()).toThrow('its pull requests are closed');

    const closed = discarded.pullRequestSettled({
      url: FIRST,
      merged: false,
      at: AT,
    });

    expect(closed.closedOut().isDeleted).toBe(true);
  });

  it('redrafts once a proposal is rejected, even when it never opened', () => {
    const rejected = waiting('proposal_1', 'proposal_2').reject({
      runId: RUN,
      id: MemoryProposalId.of('proposal_1'),
      by: UserId.of('user_1'),
      at: AT,
    });

    expect(statesOf(rejected)).toEqual([
      ['proposal_1', 'closed'],
      ['proposal_2', 'proposed'],
    ]);
    expect(rejected.hasPendingJob).toBe(true);
  });

  it('is never stored with a proposal opened in a pull request that is not open, nor one still waiting after its task was deleted', () => {
    const opened = openedIn(waiting('proposal_1'), ['proposal_1']);

    expect(() =>
      MemoryProposalSet.rehydrate({
        id: opened.id,
        taskId: TASK,
        workspaceId: opened.workspaceId,
        proposals: opened.proposals,
        pullRequests: MemoryPullRequests.none(),
        job: null,
        version: 2,
        discarded: false,
        failures: [],
      }),
    ).toThrow('opened in a pull request that is not open');
    expect(() =>
      MemoryProposalSet.rehydrate({
        id: opened.id,
        taskId: TASK,
        workspaceId: opened.workspaceId,
        proposals: waiting('proposal_1').proposals,
        pullRequests: MemoryPullRequests.none(),
        job: null,
        version: 2,
        discarded: true,
        failures: [],
      }),
    ).toThrow('after its task was deleted');
  });
});

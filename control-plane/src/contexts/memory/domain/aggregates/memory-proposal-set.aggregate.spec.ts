import { MemoryProposalSet } from '@memory/domain/aggregates/memory-proposal-set.aggregate';
import { MemoryProposal } from '@memory/domain/entities/memory-proposal.entity';
import { AnswerAlreadyTaughtError } from '@memory/domain/exceptions/answer-already-taught.error';
import { InvalidMemoryError } from '@memory/domain/exceptions/invalid-memory.error';
import { MemoryAlreadyDecidedError } from '@memory/domain/exceptions/memory-already-decided.error';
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

const PERSON = UserId.of('user_1');

const acceptedIn = (set: MemoryProposalSet, ...ids: string[]) =>
  stored(
    ids.reduce(
      (each, id) =>
        each.accept({
          runId: RUN,
          id: MemoryProposalId.of(id),
          by: PERSON,
          at: AT,
        }),
      set,
    ),
  );

const accepted = (...ids: string[]) => acceptedIn(waiting(...ids), ...ids);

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
  unwritable: [],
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
    folder: 'memory',
  }));

const statesOf = (set: MemoryProposalSet) =>
  set.proposals.map((each) => [each.id.value, each.state]);

describe('a task’s memory proposal set', () => {
  it('sends a proposal its redrafted pull request no longer holds back to wait, so a merge or close of that pull request leaves it alone', () => {
    const opened = openedIn(accepted('proposal_1', 'proposal_2'), [
      'proposal_1',
      'proposal_2',
    ]);
    const redrafted = acceptedIn(
      stored(opened.remember(proposalOf('proposal_3'))),
      'proposal_3',
    ).drafted({
      ...NOTHING,
      opened: [
        { pullRequest: pullRequestOf(1), written: writtenOf('proposal_1') },
      ],
    });

    expect(statesOf(redrafted)).toEqual([
      ['proposal_1', 'opened'],
      ['proposal_2', 'accepted'],
      ['proposal_3', 'accepted'],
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
      ['proposal_2', 'accepted'],
      ['proposal_3', 'accepted'],
    ]);
  });

  it('marks a pull request left with nothing closing and waits to close it, then rejects nothing when the close comes back', () => {
    const opened = openedIn(accepted('proposal_1'), ['proposal_1']);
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
    expect(statesOf(closed)).toEqual([['proposal_1', 'accepted']]);
    expect(closed.proposals[0]?.acceptance).toEqual({ by: PERSON, at: AT });
  });

  it('keeps what a pull request marked closing holds opened in it once a person turns out to have pushed to it, so a reject of it is refused', () => {
    const opened = openedIn(accepted('proposal_1'), ['proposal_1']);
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
      openedIn(accepted('proposal_1'), ['proposal_1']).pullRequestSettled({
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

  it('closes what is proposed, accepted or opened once its task is deleted, and keeps a job to close what a drafting running now opens before it goes', () => {
    const discarded = openedIn(
      acceptedIn(
        waiting('proposal_1', 'proposal_2', 'proposal_3'),
        'proposal_2',
        'proposal_3',
      ),
      ['proposal_3'],
    ).discard(AT);

    expect(statesOf(discarded)).toEqual([
      ['proposal_1', 'closed'],
      ['proposal_2', 'closed'],
      ['proposal_3', 'closed'],
    ]);
    expect(
      discarded.proposals.map(
        (each) => each.stage.kind === 'closed' && each.stage.by,
      ),
    ).toEqual([null, null, null]);
    expect(discarded.isDeleted).toBe(false);
    expect(discarded.hasPendingJob).toBe(true);
    expect(discarded.pullRequests.closing.map((each) => each.url)).toEqual([
      FIRST,
    ]);
  });

  it('records what it wrote in one repository when another fails, and drafts again later', () => {
    const drafted = accepted('proposal_1', 'proposal_2').drafted({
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
      ['proposal_2', 'accepted'],
    ]);
    expect(drafted.pullRequests.open.map((each) => each.number)).toEqual([1]);
    expect(drafted.job?.nextAttemptAt).toEqual(new Date(AT.getTime() + 30_000));
    expect(drafted.failures.map((each) => each.repository.value)).toEqual([
      'acme/api',
    ]);
  });

  it('settles what it wrote into a pull request it found merged or closed before it recorded it', () => {
    const found = accepted('proposal_1', 'proposal_2').drafted({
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
    const opened = openedIn(accepted('proposal_1'), ['proposal_1']);
    const held = stored(
      acceptedIn(
        stored(opened.remember(proposalOf('proposal_2'))),
        'proposal_2',
      ).drafted({
        ...NOTHING,
        held: [pullRequestOf(1)],
      }),
    );

    expect(held.pullRequests.isHeld(HANDBOOK)).toBe(true);
    expect(statesOf(held)).toEqual([
      ['proposal_1', 'opened'],
      ['proposal_2', 'accepted'],
    ]);
    expect(() =>
      held.reject({
        runId: RUN,
        id: MemoryProposalId.of('proposal_1'),
        by: UserId.of('user_1'),
        at: AT,
      }),
    ).toThrow(
      'Remove this memory from the pull request manually or close the pull request.',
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
      openedIn(accepted('proposal_1'), ['proposal_1']).discard(AT),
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

  it('redrafts once an accepted proposal is dismissed, even when it never opened', () => {
    const rejected = accepted('proposal_1', 'proposal_2').reject({
      runId: RUN,
      id: MemoryProposalId.of('proposal_1'),
      by: UserId.of('user_1'),
      at: AT,
    });

    expect(statesOf(rejected)).toEqual([
      ['proposal_1', 'closed'],
      ['proposal_2', 'accepted'],
    ]);
    expect(rejected.hasPendingJob).toBe(true);
  });

  it('records a proposal as proposed and drafts nothing until a person accepts it', () => {
    const remembered = waiting('proposal_1');

    expect(statesOf(remembered)).toEqual([['proposal_1', 'proposed']]);
    expect(remembered.hasPendingJob).toBe(false);
    expect(remembered.toWrite).toEqual([]);
    expect(remembered.awaitsReviewIn(RUN)).toBe(true);
  });

  it('drafts a proposal once a person accepts it, and refuses to accept it twice', () => {
    const once = waiting('proposal_1').accept({
      runId: RUN,
      id: MemoryProposalId.of('proposal_1'),
      by: PERSON,
      at: AT,
    });

    expect(statesOf(once)).toEqual([['proposal_1', 'accepted']]);
    expect(once.proposals[0]?.acceptance).toEqual({ by: PERSON, at: AT });
    expect(once.hasPendingJob).toBe(true);
    expect(once.toWrite.map((each) => each.id.value)).toEqual(['proposal_1']);
    expect(() =>
      stored(once).accept({
        runId: RUN,
        id: MemoryProposalId.of('proposal_1'),
        by: PERSON,
        at: AT,
      }),
    ).toThrow(MemoryAlreadyDecidedError);
    expect(() =>
      openedIn(stored(once), ['proposal_1']).accept({
        runId: RUN,
        id: MemoryProposalId.of('proposal_1'),
        by: PERSON,
        at: AT,
      }),
    ).toThrow(MemoryAlreadyDecidedError);
  });

  it('writes only accepted and opened proposals, never one still proposed', () => {
    const mixed = openedIn(
      acceptedIn(
        waiting('proposal_1', 'proposal_2', 'proposal_3'),
        'proposal_1',
        'proposal_2',
      ),
      ['proposal_1'],
    );

    expect(mixed.toWrite.map((each) => each.id.value)).toEqual([
      'proposal_1',
      'proposal_2',
    ]);
    expect(() =>
      mixed.drafted({
        ...NOTHING,
        opened: [
          {
            pullRequest: pullRequestOf(1),
            written: writtenOf('proposal_1', 'proposal_3'),
          },
        ],
      }),
    ).toThrow('drafted a proposal that is not accepted');
  });

  it('dismisses a proposal that is proposed, accepted or opened, and drafts again only when one was to be written', () => {
    const set = openedIn(
      acceptedIn(
        waiting('proposal_1', 'proposal_2', 'proposal_3'),
        'proposal_2',
        'proposal_3',
      ),
      ['proposal_3'],
    );
    const dismiss = (id: string) =>
      set.reject({
        runId: RUN,
        id: MemoryProposalId.of(id),
        by: PERSON,
        at: AT,
      });

    expect(statesOf(dismiss('proposal_1'))[0]).toEqual([
      'proposal_1',
      'closed',
    ]);
    expect(dismiss('proposal_1').hasPendingJob).toBe(false);
    expect(statesOf(dismiss('proposal_2'))[1]).toEqual([
      'proposal_2',
      'closed',
    ]);
    expect(dismiss('proposal_2').hasPendingJob).toBe(true);
    expect(statesOf(dismiss('proposal_3'))[2]).toEqual([
      'proposal_3',
      'closed',
    ]);
    expect(dismiss('proposal_3').hasPendingJob).toBe(true);
  });

  it('resolves the review of a run once none of its proposals is still proposed, whether accepted or dismissed', () => {
    const set = waiting('proposal_1', 'proposal_2');
    const first = set.accept({
      runId: RUN,
      id: MemoryProposalId.of('proposal_1'),
      by: PERSON,
      at: AT,
    });

    expect(first.awaitsReviewIn(RUN)).toBe(true);
    expect(first.pullEvents()).toEqual([]);

    const both = stored(first).reject({
      runId: RUN,
      id: MemoryProposalId.of('proposal_2'),
      by: PERSON,
      at: AT,
    });

    expect(both.awaitsReviewIn(RUN)).toBe(false);
    expect(both.pullEvents().map((each) => each.constructor.name)).toEqual([
      'MemoryReviewResolved',
    ]);

    const merged = stored(
      openedIn(stored(both), ['proposal_1']),
    ).pullRequestSettled({
      url: FIRST,
      merged: true,
      at: AT,
    });

    expect(merged.pullEvents()).toEqual([]);
  });

  it('drafts one it could not write again once, when the last open pull request of the task settles', () => {
    const second = PullRequestUrl.of('https://github.com/acme/api/pull/2');
    const drafted = stored(
      accepted('proposal_1', 'proposal_2', 'proposal_3').drafted({
        ...NOTHING,
        opened: [
          { pullRequest: pullRequestOf(1), written: writtenOf('proposal_1') },
          {
            pullRequest: {
              ...pullRequestOf(2),
              repository: Repository.of('acme/api'),
              url: second,
            },
            written: writtenOf('proposal_2'),
          },
        ],
        unwritable: [MemoryProposalId.of('proposal_3')],
      }),
    );
    const closes = (set: MemoryProposalSet, url: PullRequestUrl) =>
      stored(set.pullRequestSettled({ url, merged: false, at: AT }));

    const one = closes(drafted, FIRST);
    const both = closes(one, second);
    const drained = stored(
      both.drafted({
        ...NOTHING,
        unwritable: [MemoryProposalId.of('proposal_3')],
      }),
    );

    expect(one.hasPendingJob).toBe(false);
    expect(both.hasPendingJob).toBe(true);
    expect(drained.hasPendingJob).toBe(false);
    expect(closes(drained, second).hasPendingJob).toBe(false);
  });

  it('drafts again what a person closed a pull request on, when an accepted proposal of the task still waits to be written', () => {
    const opened = openedIn(accepted('proposal_1', 'proposal_2'), [
      'proposal_1',
    ]);

    expect(opened.hasPendingJob).toBe(false);

    const closed = opened.pullRequestSettled({
      url: FIRST,
      merged: false,
      at: AT,
    });

    expect(statesOf(closed)).toEqual([
      ['proposal_1', 'closed'],
      ['proposal_2', 'accepted'],
    ]);
    expect(closed.hasPendingJob).toBe(true);
  });

  it('is stalled while an accepted proposal waits to be written with no drafting due, and revives it, but not for one already open', () => {
    const lost = stored(accepted('proposal_1').deadLetter(AT));
    const opened = openedIn(accepted('proposal_1'), ['proposal_1']);

    expect(lost.stalled).toBe(true);
    expect(lost.revive().hasPendingJob).toBe(true);
    expect(opened.hasPendingJob).toBe(false);
    expect(opened.stalled).toBe(false);
  });

  it('is not stalled by an accepted proposal no memory set can take, and drafts it again once the team’s folders change', () => {
    const waiting = stored(
      accepted('proposal_1').drafted({
        ...NOTHING,
        unwritable: [MemoryProposalId.of('proposal_1')],
      }),
    );

    expect(statesOf(waiting)).toEqual([['proposal_1', 'accepted']]);
    expect(waiting.proposals[0]?.waitsForFolder).toBe(true);
    expect(waiting.hasPendingJob).toBe(false);
    expect(waiting.stalled).toBe(false);
    expect(waiting.foldersChangedIn(TeamId.of('team_2'))).toBe(waiting);

    const changed = waiting.foldersChangedIn(TeamId.of('team_1'));

    expect(changed.proposals[0]?.waitsForFolder).toBe(false);
    expect(changed.hasPendingJob).toBe(true);
  });

  it('drafts afresh when the team’s folders change while a drafting of an accepted proposal is in flight', () => {
    const leased = stored(
      accepted('proposal_1').leaseJob(new Date(AT.getTime() + 60_000)),
    );
    const now = new Date(AT.getTime() + 61_000);

    expect(leased.isDue(now)).toBe(false);

    const changed = leased.foldersChangedIn(TeamId.of('team_1'));

    expect(changed).not.toBe(leased);
    expect(changed.isDue(now)).toBe(true);
    expect(leased.foldersChangedIn(TeamId.of('team_2'))).toBe(leased);
    expect(
      stored(accepted('proposal_1'))
        .foldersChangedIn(TeamId.of('team_1'))
        .isDue(now),
    ).toBe(true);
  });

  it('waits for a folder no longer once a drafting writes or fails to reach it', () => {
    const waiting = stored(
      accepted('proposal_1').drafted({
        ...NOTHING,
        unwritable: [MemoryProposalId.of('proposal_1')],
      }),
    );
    const failed = stored(
      waiting.foldersChangedIn(TeamId.of('team_1')),
    ).drafted({
      ...NOTHING,
      failed: [{ repository: HANDBOOK, reason: 'GitHub did not answer' }],
    });

    expect(failed.proposals[0]?.waitsForFolder).toBe(false);
  });

  it('keeps a fresh drafting once a person accepts while a drafting holds the lease', () => {
    const leased = stored(
      accepted('proposal_1').leaseJob(new Date(AT.getTime() + 60_000)),
    );
    const now = new Date(AT.getTime() + 61_000);

    expect(leased.isDue(now)).toBe(false);

    const both = stored(
      stored(leased.remember(proposalOf('proposal_2'))).accept({
        runId: RUN,
        id: MemoryProposalId.of('proposal_2'),
        by: PERSON,
        at: now,
      }),
    );

    expect(both.isDue(now)).toBe(true);
  });

  it('is never stored with a proposal opened in a pull request that is not open, nor one still waiting after its task was deleted', () => {
    const opened = openedIn(accepted('proposal_1'), ['proposal_1']);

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

  describe('when a drafting ends after the set changed', () => {
    const minutesOn = (minutes: number) =>
      new Date(AT.getTime() + minutes * 60_000);
    const dueAt = (set: MemoryProposalSet) => set.job?.nextAttemptAt;
    const wrote = (set: MemoryProposalSet, held = false) =>
      set.drafted({
        ...NOTHING,
        opened: [
          { pullRequest: pullRequestOf(1), written: writtenOf('proposal_1') },
        ],
        held: held ? [pullRequestOf(1)] : [],
      });

    it('writes once more half a minute later, when the drafting held the newest lease or none runs', () => {
      const leased = stored(accepted('proposal_1').leaseJob(AT));
      const idle = stored(wrote(leased));
      const halfAMinuteOn = new Date(AT.getTime() + 30_000);

      expect(dueAt(leased.overtakenBy(wrote(leased), leased.job, AT))).toEqual(
        halfAMinuteOn,
      );
      expect(dueAt(idle.overtakenBy(wrote(leased), leased.job, AT))).toEqual(
        halfAMinuteOn,
      );
    });

    it('leaves it to one that began since, or is still to begin, so that slow ones do not overtake each other without end', () => {
      const first = stored(accepted('proposal_1').leaseJob(AT));
      const waits = stored(
        acceptedIn(
          stored(first.remember(proposalOf('proposal_2'))),
          'proposal_2',
        ),
      );
      const second = stored(waits.leaseJob(minutesOn(1)));

      expect(
        waits.overtakenBy(wrote(first), first.job, minutesOn(2)).job,
      ).toEqual(waits.job);

      const after = stored(
        second.overtakenBy(wrote(first), first.job, minutesOn(2)),
      );

      expect(after.job).toEqual(second.job);
      expect(statesOf(after)).toEqual([
        ['proposal_1', 'opened'],
        ['proposal_2', 'accepted'],
      ]);
      expect(
        dueAt(after.overtakenBy(wrote(second), second.job, minutesOn(9))),
      ).toEqual(new Date(minutesOn(9).getTime() + 30_000));
    });

    it('still knows that a person pushed to the pull request it found', () => {
      const leased = stored(accepted('proposal_1').leaseJob(AT));

      expect(
        leased
          .overtakenBy(wrote(leased, true), leased.job, AT)
          .pullRequests.isHeld(HANDBOOK),
      ).toBe(true);
    });
  });
});

describe('learning from an answer', () => {
  const taught = (
    id: string,
    { run = RUN, note = 4, body = 'Staging deploys on Monday.' } = {},
  ) =>
    MemoryProposal.remembering({
      id: MemoryProposalId.of(id),
      body: MemoryBody.of(body),
      scope: MemoryScope.of({ teamId: TeamId.of('team_1') }),
      provenance: MemoryProvenance.of({
        taskId: TASK,
        runId: run,
        steps: [],
        notes: [note],
        fromAnswer: true,
      }),
      recordedAt: AT,
    });
  const learned = () => waiting().learn([taught('one')]);

  it('asks for one review', () => {
    const set = waiting().learn([taught('one')]);

    expect(set.proposals.map(({ id }) => id.value)).toEqual(['one']);
    expect(set.pullEvents()).toHaveLength(1);
  });

  it('takes the same lesson again in the same run for the first one', () => {
    const set = stored(learned());

    expect(set.learn([taught('two')])).toBe(set);
  });

  it('takes nothing more from an answer', () => {
    const set = stored(learned());

    expect(() =>
      set.learn([taught('two', { body: 'Staging has two workers.' })]),
    ).toThrow(AnswerAlreadyTaughtError);
    expect(() =>
      set.learn([taught('two', { run: RunId.of('run_2') })]),
    ).toThrow(AnswerAlreadyTaughtError);
  });

  it('takes one answer at a time, and no step of a run', () => {
    expect(() =>
      waiting().learn([taught('one'), taught('two', { note: 5 })]),
    ).toThrow(InvalidMemoryError);
    expect(() => waiting().learn([proposalOf('one')])).toThrow(
      InvalidMemoryError,
    );
    expect(() => waiting().learn([])).toThrow(InvalidMemoryError);
  });

  it('takes no notes that no agent learned from', () => {
    const pattern = MemoryProposal.remembering({
      id: MemoryProposalId.of('pattern'),
      body: MemoryBody.of('Staging deploys on Monday.'),
      scope: MemoryScope.of({ teamId: TeamId.of('team_1') }),
      provenance: MemoryProvenance.of({
        taskId: TASK,
        runId: RUN,
        steps: [],
        notes: [4],
      }),
      recordedAt: AT,
    });

    expect(() => waiting().learn([pattern])).toThrow(InvalidMemoryError);
  });

  it('takes nothing for another task or for a deleted one', () => {
    const elsewhere = MemoryProposalSet.create({
      id: MemoryProposalSetId.of('set_other'),
      taskId: TaskId.of('task_other'),
      workspaceId: WorkspaceId.of('workspace_1'),
    });

    expect(() => elsewhere.learn([taught('one')])).toThrow(InvalidMemoryError);
    expect(() =>
      waiting()
        .discard(AT)
        .learn([taught('one')]),
    ).toThrow(InvalidMemoryError);
  });
});

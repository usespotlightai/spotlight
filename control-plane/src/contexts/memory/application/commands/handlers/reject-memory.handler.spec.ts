import { RejectMemoryHandler } from '@memory/application/commands/handlers/reject-memory.handler';
import { RejectMemoryCommand } from '@memory/application/commands/reject-memory.command';
import type { MemoryPullRequestsPort } from '@memory/application/ports/memory-pull-requests.port';
import type { PeoplePort } from '@memory/application/ports/people.port';
import type {
  RememberedTask,
  WorkPort,
} from '@memory/application/ports/work.port';
import { MemoryAccess } from '@memory/application/services/memory-access.service';
import { MemoryProposalSet } from '@memory/domain/aggregates/memory-proposal-set.aggregate';
import { MemoryProposal } from '@memory/domain/entities/memory-proposal.entity';
import type { MemoryProposalSetRepository } from '@memory/domain/repositories/memory-proposal-set.repository';
import { MemoryBody } from '@memory/domain/value-objects/memory-body';
import { MemoryName } from '@memory/domain/value-objects/memory-name.vo';
import { MemoryProposalId } from '@memory/domain/value-objects/memory-proposal-id.vo';
import { MemoryProposalSetId } from '@memory/domain/value-objects/memory-proposal-set-id.vo';
import { MemoryProvenance } from '@memory/domain/value-objects/memory-provenance.vo';
import { MemoryScope } from '@memory/domain/value-objects/memory-scope.vo';
import { MemorySetId } from '@memory/domain/value-objects/memory-set-id.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const AT = new Date('2026-12-10T09:00:00Z');
const TASK = TaskId.of('task_1');
const TEAM = TeamId.of('team_1');
const WORKSPACE = WorkspaceId.of('workspace_1');
const RUN = RunId.of('run_1');
const PERSON = UserId.of('user_1');
const PROPOSAL = MemoryProposalId.of('proposal_1');
// Written into the task's first pull request, in another repository.
const ANOTHER = MemoryProposalId.of('proposal_0');
const proposalOf = (id: MemoryProposalId, body: string): MemoryProposal =>
  MemoryProposal.remembering({
    id,
    body: MemoryBody.of(body),
    scope: MemoryScope.of({ teamId: TeamId.of('team_1') }),
    provenance: MemoryProvenance.of({
      taskId: TASK,
      runId: RUN,
      steps: [1],
      notes: [],
    }),
    recordedAt: AT,
  });
const writtenIn = (
  id: MemoryProposalId,
  repository: string,
  number: number,
) => ({
  pullRequest: {
    repository: Repository.of(repository),
    branch: 'spotlight/memory-task_1',
    number,
    url: PullRequestUrl.of(`https://github.com/${repository}/pull/${number}`),
  },
  written: [
    {
      proposal: id,
      setId: MemorySetId.of(`set of ${repository}`),
      name: MemoryName.of('queues-drain'),
      folder: 'memory',
    },
  ],
});

const opened = (): MemoryProposalSet =>
  MemoryProposalSet.create({
    id: MemoryProposalSetId.of('proposals_1'),
    taskId: TASK,
    workspaceId: WorkspaceId.of('workspace_1'),
  })
    .remember(proposalOf(ANOTHER, 'Uploads retry.'))
    .remember(proposalOf(PROPOSAL, 'Queues drain.'))
    .accept({ runId: RUN, id: ANOTHER, by: PERSON, at: AT })
    .accept({ runId: RUN, id: PROPOSAL, by: PERSON, at: AT })
    .drafted({
      opened: [
        writtenIn(ANOTHER, 'acme/api', 3),
        writtenIn(PROPOSAL, 'acme/handbook', 4),
      ],
      found: [],
      held: [],
      emptied: [],
      unwritable: [],
      failed: [],
      at: AT,
    });

const rejecting = (
  state: 'open' | 'merged' | 'closed',
  pushedTo = false,
  ofTheFirst: 'open' | 'merged' = 'open',
) => {
  let stored = opened();
  let saves = 0;
  let asked = 0;
  const handler = new RejectMemoryHandler(
    new MemoryAccess(
      partial<PeoplePort>({
        viewerOf: async (_teamId, by) => ({ workspaceId: WORKSPACE, by }),
        mayAct: async (_teamId, by) => by.equals(PERSON),
      }),
      partial<WorkPort>({
        task: async (id) =>
          partial<RememberedTask>({ id, workspaceId: WORKSPACE, teamId: TEAM }),
      }),
    ),
    partial<MemoryProposalSetRepository>({
      forTask: async () => stored,
      forTaskLocked: async () => stored,
      save: async (set) => {
        stored = set;
        saves += 1;
      },
    }),
    partial<MemoryPullRequestsPort>({
      stateOf: async (_workspace, repository, number) => {
        asked += 1;

        return repository.value === 'acme/handbook' && number === 4
          ? state
          : ofTheFirst;
      },
      heldByAPerson: async (_workspace, repository) =>
        repository.value === 'acme/handbook' && pushedTo,
    }),
    { inTransaction: (work) => work() },
    { now: () => AT, sleep: async () => undefined },
  );

  return {
    stage: () =>
      stored.proposals
        .filter((each) => each.id.equals(PROPOSAL))
        .map((each) => each.state),
    closedBy: () =>
      stored.proposals.flatMap(({ stage }) =>
        stage.kind === 'closed' ? [stage.by] : [],
      ),
    did: () => ({ asked, saves }),
    reject: (by = PERSON.value) =>
      handler.execute(
        new RejectMemoryCommand(
          'team_1',
          TASK.value,
          RUN.value,
          PROPOSAL.value,
          by,
        ),
      ),
  };
};

describe('rejecting a memory', () => {
  it('closes one in a pull request that is open', async () => {
    const run = rejecting('open');

    await run.reject();

    expect(run.stage()).toEqual(['closed']);
  });

  it.each(['open', 'merged'] as const)(
    'neither asks GitHub nor writes for a person who only reads the workspace, and says who can (%s)',
    async (state) => {
      const run = rejecting(state);

      await expect(run.reject('reader')).rejects.toMatchObject({
        kind: 'not-allowed',
        message:
          'Only members of the team and workspace admins can decide on its memories.',
      });

      expect(run.did()).toEqual({ asked: 0, saves: 0 });
      expect(run.stage()).toEqual(['opened']);
    },
  );

  it('is refused once its pull request merged, even before the merge is heard, and shows it merged', async () => {
    const run = rejecting('merged');

    await expect(run.reject()).rejects.toThrow('is already merged');

    expect(run.stage()).toEqual(['merged']);
  });

  it('is refused once the team closed its pull request, even before the close is heard, and shows the team let it go', async () => {
    const run = rejecting('closed');

    await expect(run.reject()).rejects.toThrow('is already closed');

    expect(run.stage()).toEqual(['closed']);
    expect(run.closedBy()).toEqual([null]);
  });

  it('is refused once a person pushed to its pull request, which stays open', async () => {
    const run = rejecting('open', true);

    await expect(run.reject()).rejects.toThrow('pushed commits to');

    expect(run.stage()).toEqual(['opened']);
  });

  it('goes by the pull request that holds it, not by the first of its task', async () => {
    const run = rejecting('open', false, 'merged');

    await run.reject();

    expect(run.stage()).toEqual(['closed']);
    expect(run.closedBy()).toEqual([PERSON]);
  });
});

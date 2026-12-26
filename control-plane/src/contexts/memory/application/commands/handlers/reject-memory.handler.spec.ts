import { RejectMemoryHandler } from '@memory/application/commands/handlers/reject-memory.handler';
import { RejectMemoryCommand } from '@memory/application/commands/reject-memory.command';
import type { MemoryPullRequestsPort } from '@memory/application/ports/memory-pull-requests.port';
import type {
  MemoryAccess,
  Reviewing,
} from '@memory/application/services/memory-access.service';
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
const RUN = RunId.of('run_1');
const PERSON = UserId.of('user_1');
const PROPOSAL = MemoryProposalId.of('proposal_1');

const opened = (): MemoryProposalSet =>
  MemoryProposalSet.create({
    id: MemoryProposalSetId.of('proposals_1'),
    taskId: TASK,
    workspaceId: WorkspaceId.of('workspace_1'),
  })
    .remember(
      MemoryProposal.remembering({
        id: PROPOSAL,
        body: MemoryBody.of('Queues drain.'),
        scope: MemoryScope.of({ teamId: TeamId.of('team_1') }),
        provenance: MemoryProvenance.of({
          taskId: TASK,
          runId: RUN,
          steps: [1],
          notes: [],
        }),
        recordedAt: AT,
      }),
    )
    .accept({ runId: RUN, id: PROPOSAL, by: PERSON, at: AT })
    .drafted({
      opened: [
        {
          pullRequest: {
            repository: Repository.of('acme/handbook'),
            branch: 'spotlight/memory-task_1',
            number: 4,
            url: PullRequestUrl.of('https://github.com/acme/handbook/pull/4'),
          },
          written: [
            {
              proposal: PROPOSAL,
              setId: MemorySetId.of('set_1'),
              name: MemoryName.of('queues-drain'),
              folder: 'memory',
            },
          ],
        },
      ],
      found: [],
      held: [],
      emptied: [],
      unwritable: [],
      failed: [],
      at: AT,
    });

const rejecting = (state: 'open' | 'merged') => {
  let stored = opened();
  const handler = new RejectMemoryHandler(
    partial<MemoryAccess>({
      ofTask: async () =>
        partial<Reviewing>({
          task: partial<Reviewing['task']>({ id: TASK }),
          access: partial<Reviewing['access']>({ by: PERSON }),
        }),
    }),
    partial<MemoryProposalSetRepository>({
      forTask: async () => stored,
      forTaskLocked: async () => stored,
      save: async (set) => {
        stored = set;
      },
    }),
    partial<MemoryPullRequestsPort>({
      stateOf: async () => state,
      heldByAPerson: async () => false,
    }),
    { inTransaction: (work) => work() },
    { now: () => AT, sleep: async () => undefined },
  );

  return {
    stage: () => stored.proposals.map((each) => each.state),
    reject: () =>
      handler.execute(
        new RejectMemoryCommand(
          'team_1',
          TASK.value,
          RUN.value,
          PROPOSAL.value,
          PERSON.value,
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

  it('is refused once its pull request merged, even before the merge is heard, and shows it merged', async () => {
    const run = rejecting('merged');

    await expect(run.reject()).rejects.toThrow('is already merged');

    expect(run.stage()).toEqual(['merged']);
  });
});

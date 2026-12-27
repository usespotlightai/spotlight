import { AcceptMemoryCommand } from '@memory/application/commands/accept-memory.command';
import { AcceptMemoryHandler } from '@memory/application/commands/handlers/accept-memory.handler';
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
import { MemoryProposalId } from '@memory/domain/value-objects/memory-proposal-id.vo';
import { MemoryProposalSetId } from '@memory/domain/value-objects/memory-proposal-set-id.vo';
import { MemoryProvenance } from '@memory/domain/value-objects/memory-provenance.vo';
import { MemoryScope } from '@memory/domain/value-objects/memory-scope.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const AT = new Date('2026-12-10T09:00:00Z');
const TASK = TaskId.of('task_1');
const TEAM = TeamId.of('team_1');
const RUN = RunId.of('run_1');
const WORKSPACE = WorkspaceId.of('workspace_1');

const accepting = () => {
  const saved: MemoryProposalSet[] = [];
  const waiting = MemoryProposalSet.create({
    id: MemoryProposalSetId.of('proposals_1'),
    taskId: TASK,
    workspaceId: WORKSPACE,
  }).remember(
    MemoryProposal.remembering({
      id: MemoryProposalId.of('proposal_1'),
      body: MemoryBody.of('Queues drain.'),
      scope: MemoryScope.of({ teamId: TEAM }),
      provenance: MemoryProvenance.of({
        taskId: TASK,
        runId: RUN,
        steps: [1],
        notes: [],
      }),
      recordedAt: AT,
    }),
  );
  const handler = new AcceptMemoryHandler(
    new MemoryAccess(
      partial<PeoplePort>({
        viewerOf: async (_teamId, by) => ({ workspaceId: WORKSPACE, by }),
        mayAct: async (_teamId, by) => by.value === 'member',
      }),
      partial<WorkPort>({
        task: async (id) =>
          partial<RememberedTask>({ id, workspaceId: WORKSPACE, teamId: TEAM }),
      }),
    ),
    partial<MemoryProposalSetRepository>({
      forTaskLocked: async () => waiting,
      save: async (set) => {
        saved.push(set);
      },
    }),
    { inTransaction: (work) => work() },
    { now: () => AT, sleep: async () => undefined },
  );

  return {
    accept: (by: string) =>
      handler.execute(
        new AcceptMemoryCommand(
          TEAM.value,
          TASK.value,
          RUN.value,
          'proposal_1',
          by,
        ),
      ),
    decided: () =>
      saved.flatMap((set) =>
        set.proposals.map((each) => [
          each.state,
          each.acceptance?.by.value ?? null,
        ]),
      ),
  };
};

describe('accepting a memory', () => {
  it('goes for a member of the team, in their name', async () => {
    const run = accepting();

    await run.accept('member');

    expect(run.decided()).toEqual([['accepted', 'member']]);
  });

  it('writes nothing for a person who only reads the workspace, and says who can', async () => {
    const run = accepting();

    await expect(run.accept('reader')).rejects.toMatchObject({
      kind: 'not-allowed',
      message:
        'Only members of the team and workspace admins can decide on its memories.',
    });

    expect(run.decided()).toEqual([]);
  });
});

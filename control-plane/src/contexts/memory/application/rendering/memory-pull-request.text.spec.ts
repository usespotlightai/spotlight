import { memoryPullRequestBody } from '@memory/application/rendering/memory-pull-request.text';
import { MemoryProposal } from '@memory/domain/entities/memory-proposal.entity';
import { MemoryBody } from '@memory/domain/value-objects/memory-body';
import { MemoryProposalId } from '@memory/domain/value-objects/memory-proposal-id.vo';
import { MemoryProvenance } from '@memory/domain/value-objects/memory-provenance.vo';
import { MemoryScope } from '@memory/domain/value-objects/memory-scope.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { describe, expect, it } from 'vitest';

const bodyFor = (
  cites: {
    steps: readonly number[];
    notes: readonly number[];
    fromAnswer?: boolean;
  },
  source: string | null,
): string =>
  memoryPullRequestBody([
    {
      path: 'memory/staging.md',
      source,
      proposal: MemoryProposal.remembering({
        id: MemoryProposalId.of('memory_1'),
        body: MemoryBody.of('Staging deploys on Monday.'),
        scope: MemoryScope.of({ teamId: TeamId.of('team_1') }),
        provenance: MemoryProvenance.of({
          taskId: TaskId.of('task_1'),
          runId: RunId.of('run_1'),
          ...cites,
        }),
        recordedAt: new Date('2026-12-30T09:00:00Z'),
      }),
    },
  ]);

describe('memoryPullRequestBody', () => {
  it('links the task when the memory comes from an answer', () => {
    const cites = { steps: [], notes: [4], fromAnswer: true };

    expect(bodyFor(cites, 'https://spotlight/tasks/1')).toContain(
      'From what a person wrote on [this task](https://spotlight/tasks/1).',
    );
    expect(bodyFor(cites, null)).toContain(
      'From what a person wrote on a task.',
    );
  });

  it('links the run and names its steps otherwise', () => {
    expect(
      bodyFor({ steps: [2, 5], notes: [] }, 'https://spotlight/runs/1'),
    ).toContain('From [this run](https://spotlight/runs/1) (steps 2, 5).');
  });

  it('links the run for a pattern of corrections, which only cites notes', () => {
    const body = bodyFor(
      { steps: [], notes: [2, 4] },
      'https://spotlight/runs/1',
    );

    expect(body).toContain('Runs of this task asked the team');
    expect(body).toContain('From [this run](https://spotlight/runs/1).');
  });
});

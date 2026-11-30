import type {
  ProposedMemoriesPort,
  ProposedMemory,
} from '@memory/application/ports/proposed-memories.port';
import { MemoryProposalSet } from '@memory/domain/aggregates/memory-proposal-set.aggregate';
import { MemoryProposal } from '@memory/domain/entities/memory-proposal.entity';
import { UnknownMemoryError } from '@memory/domain/exceptions/unknown-memory.error';
import type { MemoryProposalSetRepository } from '@memory/domain/repositories/memory-proposal-set.repository';
import { MemoryBody } from '@memory/domain/value-objects/memory-body';
import { MemoryId } from '@memory/domain/value-objects/memory-id.vo';
import { MemoryProposalSetId } from '@memory/domain/value-objects/memory-proposal-set-id.vo';
import { MemoryProvenance } from '@memory/domain/value-objects/memory-provenance.vo';
import { MemoryScope } from '@memory/domain/value-objects/memory-scope.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class ProposedMemories implements ProposedMemoriesPort {
  constructor(
    private readonly sets: MemoryProposalSetRepository,
    private readonly transaction: TransactionPort,
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort,
  ) {}

  propose(memory: ProposedMemory): Promise<string> {
    const taskId = TaskId.of(memory.taskId);

    return this.transaction.inTransaction(async () => {
      const found = await this.sets.forTask(taskId);
      const set =
        found ??
        MemoryProposalSet.create({
          id: MemoryProposalSetId.of(this.ids.generate()),
          taskId,
          workspaceId: WorkspaceId.of(memory.workspaceId),
        });
      const { cites } = memory;
      const proposal = MemoryProposal.of({
        id: MemoryId.of(this.ids.generate()),
        kind: cites.from === 'person' ? 'correction' : 'environment',
        body: MemoryBody.of(memory.body),
        scope: MemoryScope.of({
          teamId: TeamId.of(memory.teamId),
          lineId: LineId.of(memory.lineId),
        }),
        provenance: MemoryProvenance.of({
          taskId,
          runId: RunId.of(memory.runId),
          steps: cites.from === 'run' ? cites.steps : [],
          notes: cites.from === 'person' ? cites.notes : [],
        }),
        source: cites.from,
        supersedes: null,
        recordedAt: this.clock.now(),
      });
      const next = set.remember(proposal);

      if (next !== set) {
        await (found ? this.sets.save(next) : this.sets.add(next));
      }

      const stored = next.findProposal(proposal);

      if (!stored) {
        throw new UnknownMemoryError(proposal.id.value);
      }

      return stored.id.value;
    });
  }
}

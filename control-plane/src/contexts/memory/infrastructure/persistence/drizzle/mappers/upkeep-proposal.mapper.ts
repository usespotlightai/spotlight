import {
  UpkeepProposal,
  type UpkeepProposalStage,
} from '@memory/domain/entities/upkeep-proposal.entity';
import { MemoryBody } from '@memory/domain/value-objects/memory-body';
import { MemoryDecision } from '@memory/domain/value-objects/memory-decision.vo';
import { MemoryId } from '@memory/domain/value-objects/memory-id.vo';
import { UpkeepProposalId } from '@memory/domain/value-objects/upkeep-proposal-id.vo';
import type { memoryUpkeepProposal } from '@memory/infrastructure/persistence/drizzle/schemas/memory.schema';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

type ProposalRow = typeof memoryUpkeepProposal.$inferSelect;

export const decisionOf = (
  row: Pick<ProposalRow, 'decidedById' | 'decidedAt'>,
): MemoryDecision | null => {
  if ((row.decidedById === null) !== (row.decidedAt === null)) {
    throw new InconsistentStateError(
      'memory upkeep proposal',
      'has half a decision',
    );
  }

  return nonEmpty(row.decidedById) && row.decidedAt
    ? MemoryDecision.of({ by: UserId.of(row.decidedById), at: row.decidedAt })
    : null;
};

const stageOf = (row: ProposalRow): UpkeepProposalStage => {
  const decision = decisionOf(row);

  if (row.state === 'pending' && decision === null) {
    return { kind: 'pending' };
  }

  if (row.state !== 'pending' && decision !== null) {
    return { kind: row.state, decision };
  }

  throw new InconsistentStateError(
    'memory upkeep proposal',
    'is decided without a decision, or pending with one',
  );
};

export const toUpkeepProposal = (row: ProposalRow): UpkeepProposal =>
  UpkeepProposal.rehydrate({
    id: UpkeepProposalId.of(row.id),
    change: row.change,
    finding: row.finding,
    memories: row.memoryIds.map((each) => MemoryId.of(each)),
    body: row.body === null ? null : MemoryBody.of(row.body),
    reason: row.reason,
    stage: stageOf(row),
  });

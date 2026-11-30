import type { Memory } from '@memory/domain/aggregates/memory.aggregate';
import { UpkeepProposal } from '@memory/domain/entities/upkeep-proposal.entity';
import type { HeldBack } from '@memory/domain/services/held-back';
import type { MemoryId } from '@memory/domain/value-objects/memory-id.vo';
import type { UpkeepProposalId } from '@memory/domain/value-objects/upkeep-proposal-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

export const OUTCOME_FINDING = 'no-effect';

export type RetirementRefusal =
  | 'unknown'
  | 'retired'
  | 'under-review'
  | 'dismissed';

export const outcomeRetirementOf = (input: {
  id: UpkeepProposalId;
  memoryId: MemoryId;
  memory: Memory | null;
  teamId: TeamId;
  heldBack: HeldBack;
  reason: string;
}): UpkeepProposal | RetirementRefusal => {
  const { memory, heldBack, memoryId } = input;

  if (
    !memory?.id.equals(memoryId) ||
    !memory.scope.teamId.equals(input.teamId)
  ) {
    return 'unknown';
  }

  if (!memory.isActive) {
    return 'retired';
  }

  if (heldBack.isOpen(memoryId)) {
    return 'under-review';
  }

  if (heldBack.holds(memoryId, OUTCOME_FINDING)) {
    return 'dismissed';
  }

  return UpkeepProposal.retiring({
    id: input.id,
    memory: memoryId,
    finding: OUTCOME_FINDING,
    reason: input.reason,
  });
};

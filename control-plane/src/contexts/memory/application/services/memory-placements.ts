import type { MemoryProposalSet } from '@memory/domain/aggregates/memory-proposal-set.aggregate';
import type { MemorySet } from '@memory/domain/aggregates/memory-set.aggregate';
import type { MemoryProposal } from '@memory/domain/entities/memory-proposal.entity';
import type { MemoryProposalSetRepository } from '@memory/domain/repositories/memory-proposal-set.repository';
import {
  type MemoryPlacement,
  type NameInSet,
  placementsOf,
} from '@memory/domain/services/memory-drafting';

const openElsewhere = async (
  proposals: MemoryProposalSetRepository,
  set: MemoryProposalSet,
  memorySets: readonly MemorySet[],
): Promise<NameInSet[]> => {
  const others = (
    await Promise.all(memorySets.map((each) => proposals.writtenTo(each.id)))
  )
    .flat()
    .filter((each) => !each.id.equals(set.id));

  return others.flatMap((other) =>
    other.proposals.flatMap((each) =>
      each.state === 'opened' && each.written
        ? [{ setId: each.written.setId, name: each.written.name }]
        : [],
    ),
  );
};

/**
 * Where a set's proposals are written: what a drafting writes, then any others shown with them, placed against the
 * names other tasks' open pull requests add to the same memory sets.
 */
export const placementsIn = async (
  proposals: MemoryProposalSetRepository,
  set: MemoryProposalSet,
  memorySets: readonly MemorySet[],
  shown: readonly MemoryProposal[] = [],
): Promise<readonly MemoryPlacement[]> =>
  placementsOf(
    [
      ...set.toWrite,
      ...shown.filter(
        (each) => !set.toWrite.some((one) => one.id.equals(each.id)),
      ),
    ],
    memorySets,
    await openElsewhere(proposals, set, memorySets),
  );

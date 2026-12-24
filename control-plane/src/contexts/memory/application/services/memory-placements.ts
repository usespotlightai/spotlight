import type { MemoryProposalSet } from '@memory/domain/aggregates/memory-proposal-set.aggregate';
import type { MemorySet } from '@memory/domain/aggregates/memory-set.aggregate';
import type { MemoryProposal } from '@memory/domain/entities/memory-proposal.entity';
import type { MemoryProposalSetRepository } from '@memory/domain/repositories/memory-proposal-set.repository';
import type { MemorySetRepository } from '@memory/domain/repositories/memory-set.repository';
import {
  type MemoryPlacement,
  placementsOf,
  type SharedFolders,
} from '@memory/domain/services/memory-drafting';

const sharedFolders = async (
  repositories: PlacementRepositories,
  set: MemoryProposalSet,
  memorySets: readonly MemorySet[],
): Promise<SharedFolders> => {
  const shared = await Promise.all(
    memorySets.map(async ({ id, workspaceId, source }) => {
      if (!source) {
        return { sets: [], written: [] };
      }

      const folder = { workspaceId, source };
      const [sets, written] = await Promise.all([
        repositories.sets.sending(folder),
        repositories.proposals.writtenTo(id, folder),
      ]);

      return { sets, written };
    }),
  );
  const others = shared
    .flatMap((each) => each.written)
    .filter((each) => !each.id.equals(set.id));

  return {
    sets: shared.flatMap((each) => each.sets),
    written: [...others, set].flatMap((each) => each.proposals),
  };
};

export interface PlacementRepositories {
  readonly proposals: MemoryProposalSetRepository;
  readonly sets: MemorySetRepository;
}

/**
 * Where a set's proposals are written: what a drafting writes, then any others shown with them, placed against what
 * other memory sets and other tasks have in the same folders.
 */
export const placementsIn = async (
  repositories: PlacementRepositories,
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
    await sharedFolders(repositories, set, memorySets),
  );

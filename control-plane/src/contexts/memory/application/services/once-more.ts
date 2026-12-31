import { MemoryProposalSetAlreadyOpenError } from '@memory/domain/exceptions/memory-proposal-set-already-open.error';
import { MemoryProposalSetVersionConflictError } from '@memory/domain/exceptions/memory-proposal-set-version-conflict.error';

/** Does it again when another run changed the proposals of the task in between. */
export const onceMore = <T>(work: () => Promise<T>): Promise<T> =>
  work().catch((error: unknown) => {
    if (
      error instanceof MemoryProposalSetVersionConflictError ||
      error instanceof MemoryProposalSetAlreadyOpenError
    ) {
      return work();
    }
    throw error;
  });

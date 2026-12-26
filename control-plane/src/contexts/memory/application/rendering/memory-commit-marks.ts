import type { MemoryProposalSetId } from '@memory/domain/value-objects/memory-proposal-set-id.vo';
import type { MemoryRetirementId } from '@memory/domain/value-objects/memory-retirement-id.vo';

/** The line every commit Spotlight writes for a task's memory proposals ends with. */
export const memoryProposalsMark = (id: MemoryProposalSetId): string =>
  `Spotlight-Memory-Proposals: ${id.value}`;

/** The branch the pull request that retires a memory comes from. */
export const memoryRetirementBranch = (id: MemoryRetirementId): string =>
  `spotlight/forget-${id.value.slice(0, 8)}`;

/** The line every commit Spotlight writes to retire a memory ends with. */
export const memoryRetirementMark = (id: MemoryRetirementId): string =>
  `Spotlight-Memory-Retirement: ${id.value}`;

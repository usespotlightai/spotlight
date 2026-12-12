import { MemoriesUsed } from '@memory/domain/events/memories-used.event';
import { MemoryReviewRequested } from '@memory/domain/events/memory-review-requested.event';
import { MemoryReviewResolved } from '@memory/domain/events/memory-review-resolved.event';
import { MemorySetCreated } from '@memory/domain/events/memory-set-created.event';
import { MemorySetDeleted } from '@memory/domain/events/memory-set-deleted.event';
import { MemorySetUpdated } from '@memory/domain/events/memory-set-updated.event';
import { BriefingAbout } from '@memory/domain/value-objects/briefing-about.vo';
import { MemoryBody } from '@memory/domain/value-objects/memory-body';
import { MemoryFile } from '@memory/domain/value-objects/memory-file.vo';
import { MemoryKey } from '@memory/domain/value-objects/memory-key.vo';
import { MemoryName } from '@memory/domain/value-objects/memory-name.vo';
import { MemoryPath } from '@memory/domain/value-objects/memory-path.vo';
import { MemoryProposalId } from '@memory/domain/value-objects/memory-proposal-id.vo';
import { MemoryProposalSetId } from '@memory/domain/value-objects/memory-proposal-set-id.vo';
import { MemoryProvenance } from '@memory/domain/value-objects/memory-provenance.vo';
import { MemoryPullRequests } from '@memory/domain/value-objects/memory-pull-request.vo';
import { MemoryRetirementId } from '@memory/domain/value-objects/memory-retirement-id.vo';
import { MemoryRevisionId } from '@memory/domain/value-objects/memory-revision-id.vo';
import { MemoryScope } from '@memory/domain/value-objects/memory-scope.vo';
import { MemorySetId } from '@memory/domain/value-objects/memory-set-id.vo';
import { MemorySetPlace } from '@memory/domain/value-objects/memory-set-place.vo';
import { MemorySetSource } from '@memory/domain/value-objects/memory-set-source.vo';
import { PlannedMemories } from '@memory/domain/value-objects/planned-memories.vo';
import { RecallWords } from '@memory/domain/value-objects/recall-words.vo';
import { StandingMemory } from '@memory/domain/value-objects/standing-memory.vo';

export const MEMORY_PAYLOAD_TYPES = [
  MemoryProposalSetId,
  MemoryProposalId,
  MemoryProvenance,
  MemoryRevisionId,
  MemorySetId,
  MemoryRetirementId,
  MemoryName,
  MemoryKey,
  PlannedMemories,
  MemoryFile,
  MemoryPath,
  MemoryScope,
  MemorySetPlace,
  MemorySetSource,
  MemoryPullRequests,
  StandingMemory,
  MemoryReviewRequested,
  MemoryReviewResolved,
  MemoriesUsed,
  MemorySetCreated,
  MemorySetUpdated,
  MemorySetDeleted,
  MemoryBody,
  RecallWords,
  BriefingAbout,
] as const;

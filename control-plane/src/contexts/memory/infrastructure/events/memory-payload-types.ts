import { MemoriesUsed } from '@memory/domain/events/memories-used.event';
import { MemoryApproved } from '@memory/domain/events/memory-approved.event';
import { MemoryCreated } from '@memory/domain/events/memory-created.event';
import { MemoryMerged } from '@memory/domain/events/memory-merged.event';
import { MemoryRestored } from '@memory/domain/events/memory-restored.event';
import { MemoryRetirementApproved } from '@memory/domain/events/memory-retirement-approved.event';
import { MemoryReviewReopened } from '@memory/domain/events/memory-review-reopened.event';
import { MemoryReviewRequested } from '@memory/domain/events/memory-review-requested.event';
import { MemoryReviewResolved } from '@memory/domain/events/memory-review-resolved.event';
import { MemoryUpkeepProposed } from '@memory/domain/events/memory-upkeep-proposed.event';
import { MemoryUpkeepSettled } from '@memory/domain/events/memory-upkeep-settled.event';
import { MemoryUpkeepSwept } from '@memory/domain/events/memory-upkeep-swept.event';
import { UpkeepProposalApproved } from '@memory/domain/events/upkeep-proposal-approved.event';
import { BriefingAbout } from '@memory/domain/value-objects/briefing-about.vo';
import { ConsolidationRound } from '@memory/domain/value-objects/consolidation-round.vo';
import { DuplicateQuestion } from '@memory/domain/value-objects/duplicate-question.vo';
import { DuplicateVerdict } from '@memory/domain/value-objects/duplicate-verdict.vo';
import { MemoryBody } from '@memory/domain/value-objects/memory-body';
import { MemoryDecision } from '@memory/domain/value-objects/memory-decision.vo';
import { MemoryHandle } from '@memory/domain/value-objects/memory-handle.vo';
import { MemoryId } from '@memory/domain/value-objects/memory-id.vo';
import { MemoryPath } from '@memory/domain/value-objects/memory-path.vo';
import { MemoryPredecessor } from '@memory/domain/value-objects/memory-predecessor.vo';
import { MemoryProposalSetId } from '@memory/domain/value-objects/memory-proposal-set-id.vo';
import { MemoryProvenance } from '@memory/domain/value-objects/memory-provenance.vo';
import { MemoryRetirement } from '@memory/domain/value-objects/memory-retirement.vo';
import { MemoryScope } from '@memory/domain/value-objects/memory-scope.vo';
import { MemoryUpkeepId } from '@memory/domain/value-objects/memory-upkeep-id.vo';
import { RecallWords } from '@memory/domain/value-objects/recall-words.vo';
import { UpkeepProposalId } from '@memory/domain/value-objects/upkeep-proposal-id.vo';

export const MEMORY_PAYLOAD_TYPES = [
  ConsolidationRound,
  MemoryProposalSetId,
  MemoryProvenance,
  MemoryId,
  MemoryPath,
  MemoryPredecessor,
  MemoryScope,
  MemoryReviewRequested,
  MemoriesUsed,
  MemoryApproved,
  MemoryReviewReopened,
  MemoryReviewResolved,
  MemoryCreated,
  MemoryMerged,
  MemoryRetirementApproved,
  MemoryRestored,
  MemoryDecision,
  MemoryRetirement,
  MemoryHandle,
  MemoryBody,
  RecallWords,
  BriefingAbout,
  MemoryUpkeepId,
  UpkeepProposalId,
  MemoryUpkeepSwept,
  MemoryUpkeepProposed,
  MemoryUpkeepSettled,
  UpkeepProposalApproved,
  DuplicateVerdict,
  DuplicateQuestion,
] as const;

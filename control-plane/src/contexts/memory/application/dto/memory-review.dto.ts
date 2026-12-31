import type { MemoryDto } from '@memory/application/dto/memory.dto';
import {
  MEMORY_PROPOSAL_ENDINGS,
  type MemoryProposalEnding,
} from '@memory/domain/entities/memory-proposal.entity';
import { MEMORY_PROPOSAL_STATES } from '@memory/domain/lifecycles/memory-proposal.lifecycle';

export const MEMORY_STATE_NAMES = MEMORY_PROPOSAL_STATES;
export const MEMORY_ENDING_NAMES = MEMORY_PROPOSAL_ENDINGS;
/** A memory pull request as the code host shows it: one Spotlight is about to close is still open there. */
export const MEMORY_PULL_REQUEST_STATE_NAMES = [
  'open',
  'merged',
  'closed',
] as const;

export interface MemoryProvenanceStepDto {
  readonly index: number;
  readonly kind: string;
  readonly text: string;
}

export interface PersonDto {
  readonly id: string;
  readonly name: string | null;
  readonly image: string | null;
}

export interface MemoryProvenanceNoteDto {
  readonly position: number;
  readonly by: string;
  readonly author: PersonDto | null;
  readonly text: string;
}

/** A run that worked on the task, or what a person answered the agent that looks after it. */
export const MEMORY_SOURCE_NAMES = ['run', 'answer'] as const;

export type MemorySourceName = (typeof MEMORY_SOURCE_NAMES)[number];

/** A memory of the team about something alike. */
export interface AlikeMemoryDto {
  readonly key: string;
  readonly body: string;
}

export interface ForgettingDto {
  readonly key: string;
  readonly reason: string;
}

export interface MemoryPullRequestDto {
  readonly url: string;
  readonly state: string;
  readonly held: boolean;
}

/**
 * Where a proposal is written, or would be: its key, the folder of its memory set and the file in it, the file's
 * text, and the Terraform to copy when Spotlight cannot write to the folder.
 */
export interface MemoryDraftDto {
  readonly key: string;
  readonly folder: {
    readonly repository: string;
    readonly path: string;
  } | null;
  readonly file: string | null;
  readonly text: string;
  readonly hcl: string;
  readonly writable: boolean;
}

export interface ProposedMemoryDto {
  readonly id: string;
  readonly body: string;
  readonly state: string;
  readonly scope: string;
  readonly repository: string | null;
  readonly paths: readonly string[];
  readonly forgets: ForgettingDto | null;
  readonly draft: MemoryDraftDto;
  readonly pullRequest: MemoryPullRequestDto | null;
  readonly acceptedBy: PersonDto | null;
  readonly closedBy: PersonDto | null;
  readonly settledAt: string | null;
  readonly ending: MemoryProposalEnding | null;
  readonly harness: string | null;
  readonly steps: readonly MemoryProvenanceStepDto[];
  readonly notes: readonly MemoryProvenanceNoteDto[];
  readonly restsOn: MemorySourceName;
  readonly alike: readonly AlikeMemoryDto[];
}

export interface MemoryDraftFailureDto {
  readonly repository: string;
  readonly reason: string;
  readonly at: string;
}

export interface RunProposalsDto {
  readonly taskId: string;
  readonly runId: string;
  readonly memories: readonly ProposedMemoryDto[];
  readonly failures: readonly MemoryDraftFailureDto[];
}

export interface MemoryReviewDto extends RunProposalsDto {
  readonly mayDecide: boolean;
}

export interface RunMemoriesDto {
  readonly briefed: readonly MemoryDto[];
  readonly omitted: readonly MemoryDto[];
  readonly recalled: readonly MemoryDto[];
  readonly proposed: readonly ProposedMemoryDto[];
  readonly reviewItemId: string | null;
}

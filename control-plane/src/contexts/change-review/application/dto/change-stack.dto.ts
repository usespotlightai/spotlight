import { CHANGE_STACK_STATES } from '@change-review/domain/lifecycles/change-stack.lifecycle';
import { ANSWER_GRADINGS } from '@change-review/domain/lifecycles/question-answer.lifecycle';
import type { UncheckedFiles } from '@change-review/domain/services/unchecked-files';
import type { SkipCode } from '@change-review/domain/value-objects/stack-check.vo';
import type { StackFailure } from '@change-review/domain/value-objects/stack-progress.vo';
import { RUN_WAIT_REASON_FACTS } from '@runs/application/ports/run-facts.port';

export const CHANGE_STACK_STATE_NAMES = CHANGE_STACK_STATES;

export const STACK_CHECK_STATUS_NAMES = [
  'waiting',
  'checked',
  'skipped',
] as const;

export const COHORT_KIND_NAMES = ['change', 'incidental'] as const;

export const ANSWER_VERDICT_NAMES = [
  'right',
  'partly-right',
  'missed',
] as const;

export const ANSWER_GRADING_NAMES = ANSWER_GRADINGS;

export const LAYER_REVISION_STATUS_NAMES = [
  'unchanged',
  'modified',
  'added',
] as const;

export const DIFF_FILE_STATUS_NAMES = [
  'added',
  'deleted',
  'modified',
  'renamed',
] as const;

interface DiffHunkDto {
  readonly id: string;
  readonly oldStart: number;
  readonly oldLines: number;
  readonly newStart: number;
  readonly newLines: number;
  readonly patch: string;
}

export interface DiffFileDto {
  readonly path: string;
  readonly previousPath: string | null;
  readonly status: (typeof DIFF_FILE_STATUS_NAMES)[number];
  readonly binary: boolean;
  readonly hunks: readonly DiffHunkDto[];
}

export interface QuestionAnswerDto {
  readonly questionId: string;
  readonly reply: string | null;
  readonly grading: (typeof ANSWER_GRADING_NAMES)[number];
  readonly verdict: (typeof ANSWER_VERDICT_NAMES)[number] | null;
  readonly feedback: string | null;
  readonly expected: string | null;
  readonly outdated: boolean;
}

interface LayerRevisionDto {
  readonly status: (typeof LAYER_REVISION_STATUS_NAMES)[number];
  readonly previous: string | null;
}

export interface RemovedLayerDto {
  readonly previous: string;
  readonly cohort: string;
  readonly title: string;
}

interface LayerQuestionDto {
  readonly id: string;
  readonly question: string;
  readonly hunks: readonly string[];
  readonly answered: QuestionAnswerDto | null;
}

export interface StackLayerDto {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly dependsOn: readonly {
    readonly layer: string;
    readonly because: readonly string[];
  }[];
  readonly hunks: readonly {
    readonly hunk: string;
  }[];
  readonly notes: readonly {
    readonly path: string;
    readonly note: string;
  }[];
  readonly questions: readonly LayerQuestionDto[];
  readonly revision: LayerRevisionDto | null;
}

export interface StackCohortDto {
  readonly id: string;
  readonly kind: (typeof COHORT_KIND_NAMES)[number];
  readonly title: string;
  readonly intent: string;
  readonly layers: readonly StackLayerDto[];
}

export interface OutlinedCohortDto extends Omit<StackCohortDto, 'layers'> {
  readonly layers: readonly Omit<StackLayerDto, 'questions' | 'revision'>[];
}

export interface CheckedStepDto {
  readonly step: string;
  readonly passed: boolean;
  readonly output: string;
  readonly durationMs: number;
}

interface StackSkipDto {
  readonly code: SkipCode;
  readonly detail: string | null;
  readonly attempts: number | null;
}

export interface StackCheckDto {
  readonly command: string;
  readonly status: (typeof STACK_CHECK_STATUS_NAMES)[number];
  readonly skip: StackSkipDto | null;
  readonly wholeFailed: boolean;
  readonly unchecked: UncheckedFiles;
  readonly whole: CheckedStepDto | null;
  readonly layers: readonly CheckedStepDto[];
}

// What a stack still drafting waits for: a runner for its session, as Runs says why a run waits, the draft of another stack of the same change, or its next try.
export const STACK_WAIT_REASON_NAMES = [
  ...RUN_WAIT_REASON_FACTS,
  'shared-draft',
  'next-try',
] as const;

export interface StackWaitDto {
  readonly reason: (typeof STACK_WAIT_REASON_NAMES)[number];
  // Until when, where that is known: for a usage limit, a rejected credential and the next try.
  readonly until: string | null;
  // When Spotlight stops waiting, set in place of `until` where the hold on a harness ends later than that.
  readonly stopsAt: string | null;
  // Set for hosts-offline.
  readonly quiet: {
    readonly hosts: readonly string[];
    readonly since: string | null;
  } | null;
  // Set for image-unavailable.
  readonly image: string | null;
  // The held harness, or the one that no online host has.
  readonly harness: string | null;
}

export interface ChangeStackDto {
  readonly id: string;
  readonly repository: string | null;
  readonly state: (typeof CHANGE_STACK_STATE_NAMES)[number];
  readonly failure: StackFailure | null;
  readonly startedAt: string;
  readonly completedAt: string | null;
  readonly files: readonly DiffFileDto[];
  readonly cohorts: readonly StackCohortDto[];
  readonly removed: readonly RemovedLayerDto[];
  readonly check: StackCheckDto | null;
  readonly runId: string | null;
  readonly push: PushOriginDto | null;
  // Null when it does not wait, as while a session drafts it.
  readonly waitsFor: StackWaitDto | null;
  // Since when a stack still drafting waits for the session that drafts it. After `MAX_WAIT_MS` it stops waiting.
  readonly awaitingDraftSince: string | null;
  // Whether the person who reads it may ask for one more session, after it failed.
  readonly canGenerateAgain: boolean;
}

interface PushOriginDto {
  readonly head: string;
  readonly pushedBy: string | null;
}

interface PublicLayerQuestionDto {
  readonly id: string;
  readonly question: string;
  readonly hunks: readonly string[];
}

interface PublicStackLayerDto extends Omit<StackLayerDto, 'questions'> {
  readonly questions: readonly PublicLayerQuestionDto[];
}

interface PublicStackCohortDto extends Omit<StackCohortDto, 'layers'> {
  readonly layers: readonly PublicStackLayerDto[];
}

export interface PublicChangeStackDto {
  readonly id: string;
  readonly repository: string;
  readonly state: (typeof CHANGE_STACK_STATE_NAMES)[number];
  readonly failure: StackFailure | null;
  readonly files: readonly DiffFileDto[];
  readonly cohorts: readonly PublicStackCohortDto[];
  readonly removed: readonly RemovedLayerDto[];
}

export interface PublicChangeStacksDto {
  readonly stacks: readonly PublicChangeStackDto[];
}

export interface ChangeStacksDto {
  readonly stacks: readonly ChangeStackDto[];
}

export interface LatestChangeStackDto {
  readonly repository: string | null;
  readonly state: (typeof CHANGE_STACK_STATE_NAMES)[number];
  readonly checkStatus: (typeof STACK_CHECK_STATUS_NAMES)[number] | null;
  readonly added: number;
  readonly removed: number;
  readonly waitsFor: StackWaitDto | null;
}

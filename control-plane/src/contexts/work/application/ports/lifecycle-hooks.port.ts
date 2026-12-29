import type { TaskViewDto } from '@work/application/ports/task-views.port';

export const LIFECYCLE_HOOKS = Symbol('LIFECYCLE_HOOKS');

export type BeforeHookEvent =
  | {
      readonly on: 'tool.using';
      readonly tool: string;
      readonly inputs: Readonly<Record<string, unknown>>;
    }
  | { readonly on: 'run.starting' }
  | {
      readonly on: 'handover.submitting';
      readonly to: string | null;
      readonly note: string;
    }
  | {
      readonly on: 'pull-request.opening';
      // The open pull request a push adds files to. Null while it is being opened.
      readonly pullRequest: string | null;
      readonly repository: string;
      readonly branch: string;
      readonly title: string;
      readonly changed: readonly string[];
      // False when GitHub may have left changed paths out.
      readonly changedComplete: boolean;
    };

export interface ToolUsedHookEvent {
  readonly on: 'tool.used';
  readonly tool: string;
  readonly inputs: Readonly<Record<string, unknown>>;
  readonly output: unknown;
  readonly failed: boolean;
}

interface BriefingSectionDto {
  readonly hook: string;
  readonly text: string;
}

interface SkippedHookDto {
  readonly hook: string;
  readonly because: string;
}

export interface PlannedHookDto {
  readonly key: string;
  readonly definition: Readonly<Record<string, unknown>> | null;
  readonly removed: boolean;
}

export type GatedHookEvent = Exclude<BeforeHookEvent, { on: 'run.starting' }>;

export type PullRequestHookEvent = Extract<
  BeforeHookEvent,
  { on: 'pull-request.opening' }
>;

export interface PushHookDecision {
  // Null when the push may go on.
  readonly denial: string | null;
  // A hook had no say in it, because it failed, was broken or gave no answer.
  readonly afterFailure: boolean;
}

export type HookDecision =
  | { readonly kind: 'allowed' }
  | { readonly kind: 'denied'; readonly reason: string };

export type RunStartHookDecision =
  | {
      readonly kind: 'allowed';
      readonly sections: readonly BriefingSectionDto[];
    }
  | { readonly kind: 'denied'; readonly reason: string };

export type ReplayHookDecision =
  | {
      readonly kind: 'allowed';
      readonly sections: readonly BriefingSectionDto[];
      readonly skipped: readonly SkippedHookDto[];
    }
  | { readonly kind: 'denied'; readonly reason: string };

export interface LifecycleHooksPort {
  listens(teamId: string, on: BeforeHookEvent['on']): Promise<boolean>;

  /** Names the team's hooks on an event as they stand: another name once one is added, changed or deleted. Null when it has none. */
  revisionOf(teamId: string, on: BeforeHookEvent['on']): Promise<string | null>;

  before(task: TaskViewDto, event: GatedHookEvent): Promise<HookDecision>;

  /** Asks about a push that adds files to an open pull request. */
  beforePush(
    task: TaskViewDto,
    event: PullRequestHookEvent,
    until: Date,
  ): Promise<PushHookDecision>;

  beforeRunStart(task: TaskViewDto, until: Date): Promise<RunStartHookDecision>;

  beforeReplayStart(
    task: TaskViewDto,
    until: Date,
    planned: readonly PlannedHookDto[],
  ): Promise<ReplayHookDecision>;

  after(
    task: TaskViewDto,
    event: ToolUsedHookEvent,
    occurrence: string,
  ): Promise<void>;
}

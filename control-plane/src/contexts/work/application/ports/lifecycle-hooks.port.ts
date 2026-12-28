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

  before(task: TaskViewDto, event: GatedHookEvent): Promise<HookDecision>;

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

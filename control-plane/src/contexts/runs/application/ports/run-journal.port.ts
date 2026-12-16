import type { HookCallTrace } from '@runs/application/ports/hook-traces.port';
import type { MeteredToolCall } from '@runs/application/ports/tool-meters.port';
import type {
  HOOK_BRIEFED,
  HOOK_UNBRIEFED,
  HOOK_CALLED,
  PROVISION_FAILED,
  RUN_PAUSED,
  RUNNER_UPDATED,
  TOOL_METERED,
} from '@runs/domain/value-objects/journal-entry-type';
import type { RunAttempt } from '@runs/domain/value-objects/run-attempt.vo';

export const RUN_JOURNAL = Symbol('RUN_JOURNAL');

export interface JournalEntry {
  readonly seq: number;
  readonly type: string;
  readonly at: Date;
  readonly message?: string;
  readonly data?: string;
}

export interface AppendedEntry extends JournalEntry {
  readonly inserted: boolean;
}

interface HookCalledFacts {
  readonly type: typeof HOOK_CALLED;
  readonly call: HookCallTrace;
}

interface ProvisionFailedFacts {
  readonly type: typeof PROVISION_FAILED;
  readonly failure: string;
  readonly detail: string;
}

interface RunPausedFacts {
  readonly type: typeof RUN_PAUSED;
  readonly resumesAtOnce: boolean;
}

interface HookBriefedFacts {
  readonly type: typeof HOOK_BRIEFED;
  readonly hook: string;
  readonly text: string;
}

interface HookUnbriefedFacts {
  readonly type: typeof HOOK_UNBRIEFED;
  readonly hook: string;
}

interface RunnerUpdatedFacts {
  readonly type: typeof RUNNER_UPDATED;
}

interface ToolMeteredFacts {
  readonly type: typeof TOOL_METERED;
  readonly call: MeteredToolCall;
}

export type ControlPlaneFacts =
  | HookCalledFacts
  | ProvisionFailedFacts
  | RunPausedFacts
  | ToolMeteredFacts
  | HookBriefedFacts
  | HookUnbriefedFacts
  | RunnerUpdatedFacts;

export interface UnreadableFacts {
  readonly type: 'unreadable';
  readonly entryType: string;
}

export type ControlPlaneEntry = ControlPlaneFacts & { readonly at: Date };

export interface RunJournalPort {
  append(attempt: RunAttempt, entries: readonly JournalEntry[]): Promise<void>;

  appendControlPlaneEntry(
    attempt: RunAttempt,
    entry: ControlPlaneEntry,
    occurrence: string,
  ): Promise<AppendedEntry>;
}

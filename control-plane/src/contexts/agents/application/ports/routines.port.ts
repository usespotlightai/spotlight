import type { WakeUpPlaceView } from '@agents/application/contracts/wake-up.contract';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

export const ROUTINES = Symbol('ROUTINES');

/** Once at a time, or again and again. An event routine comes only from Terraform. */
export type RoutineSchedule = { readonly at: Date } | { readonly cron: string };

export type RoutineActor =
  | { readonly kind: 'agent'; readonly runId: RunId }
  | { readonly kind: 'person'; readonly userId: UserId };

export interface RoutineView {
  readonly id: string;
  readonly agentId: string;
  readonly title: string;
  readonly instruction: string;
  readonly schedule:
    | RoutineSchedule
    | { readonly on: string; readonly match: Readonly<Record<string, string>> };
  readonly timezone: string;
  readonly place: WakeUpPlaceView;
  // Paused: it stopped itself after three turns that failed.
  readonly state: 'active' | 'paused' | 'finished';
  readonly by: {
    readonly kind: 'agent' | 'person' | 'terraform';
    // The run of the agent, or the person.
    readonly id: string | null;
  };
  readonly definedIn: 'app' | 'terraform';
  // Null for an event routine, and for one that is not active.
  readonly nextDueAt: Date | null;
}

export interface PlannedRoutine {
  readonly agentId: AgentId;
  // What is planned in a thread works in the main chat.
  readonly place: Exclude<WakeUpPlaceView, { kind: 'thread' }>;
  readonly title: string;
  readonly instruction: string;
  readonly schedule: RoutineSchedule;
  // Null when the zone of the person who asked is not known: UTC.
  readonly timezone: string | null;
  readonly by: RoutineActor;
}

export interface RoutineChange {
  readonly agentId: AgentId;
  readonly routineId: string;
  // As in ofAgent.
  readonly viewer: UserId | null;
  readonly title?: string;
  readonly instruction?: string;
  readonly schedule?: RoutineSchedule;
  readonly timezone?: string;
  readonly by: RoutineActor;
}

export interface RoutinesPort {
  // The routines of the team chat, and those of the private chats of this viewer. Without a viewer, only the former.
  ofAgent(
    agentId: AgentId,
    viewer: UserId | null,
  ): Promise<readonly RoutineView[]>;

  // Refuses, with a domain error that says why, a schedule, title or instruction that a routine cannot have.
  plan(planned: PlannedRoutine): Promise<RoutineView>;

  // Null when the agent has no such routine that this viewer sees. Refuses one that Terraform declares.
  change(change: RoutineChange): Promise<RoutineView | null>;

  // False when the agent has no such routine that this viewer sees. Refuses one that Terraform declares.
  cancel(cancelled: {
    readonly agentId: AgentId;
    readonly routineId: string;
    readonly viewer: UserId | null;
    readonly by: RoutineActor;
  }): Promise<boolean>;
}

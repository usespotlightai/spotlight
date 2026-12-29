import type { AssistRunsOn } from '@assist/application/ports/assist-sessions.port';
import type { AssistHarness } from '@assist/domain/aggregates/assist-session.aggregate';
import type { AssistPurpose } from '@assist/domain/value-objects/assist-purpose.vo';
import type { AssistSessionId } from '@assist/domain/value-objects/assist-session-id.vo';
import type { QueuedWaitFact } from '@runs/application/ports/queued-waits.port';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const RUNS = Symbol('ASSIST_RUNS');

export const ASSIST_OWNER = 'assist';

/** The kind of requester a session's run names, with the session's id. */
export const ASSIST_REQUESTER_KIND = 'session';

/** The task a run worked on and the station it ran at, by their names; null where it had none. */
export interface RunWork {
  readonly runId: RunId;
  readonly task: string | null;
  readonly station: string | null;
}

export interface AssistRunOrder {
  readonly run: RunId;
  readonly session: AssistSessionId;
  readonly workspaceId: WorkspaceId;
  readonly purpose: AssistPurpose;
  readonly basedOn: RunId;
  readonly briefing: string;
  readonly files: Readonly<Record<string, string>>;
  // In place of the base run's harness, model and effort, with a harness profile; null takes the base run's.
  readonly runsOn: AssistRunsOn | null;
}

export type AssistRunEnqueueing =
  | { readonly outcome: 'enqueued'; readonly on: AssistHarness }
  | { readonly outcome: 'no-harness' }
  | { readonly outcome: 'base-run-elsewhere' }
  | { readonly outcome: 'refused' };

export interface RunsPort {
  /** Queues the session's run on the harness, model, effort, placement and restorable archive of its base run, on the order's model and effort where it names them. */
  enqueue(order: AssistRunOrder): Promise<AssistRunEnqueueing>;

  isLeasedBy(run: RunId, runnerId: string): Promise<boolean>;

  /** The task and station each run worked on, where work dispatched it. */
  workOf(runs: readonly RunId[]): Promise<readonly RunWork[]>;

  /** Why the queued ones of these runs wait. */
  waitsOf(runs: readonly RunId[]): Promise<readonly QueuedWaitFact[]>;

  cancel(run: RunId, reason: string): Promise<void>;

  /** Cancels the run while no runner ever took it; one that lost its runner and is queued again goes on. Answers whether it will never start. */
  cancelUnstarted(run: RunId, reason: string): Promise<boolean>;
}

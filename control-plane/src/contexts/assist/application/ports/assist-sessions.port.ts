import type { AssistState } from '@assist/domain/value-objects/assist-state.vo';
import type { JsonObject } from '@shared-kernel/domain/json-value';

export type { AssistFailureReason } from '@assist/domain/value-objects/assist-failure-reason.vo';
export type { AssistState } from '@assist/domain/value-objects/assist-state.vo';

export const ASSIST_SESSIONS = Symbol('ASSIST_SESSIONS');

/** A harness profile as the ordering context read it: permissions, MCP servers, each harness's own settings and secrets. */
interface AssistProfile {
  readonly key: string;
  readonly rules: readonly {
    readonly decision: 'allow' | 'ask' | 'deny';
    readonly kind: 'read' | 'edit' | 'execute';
    readonly pattern: string | null;
  }[];
  readonly mcpServers: readonly {
    readonly name: string;
    readonly command: string;
    readonly args: readonly string[];
    readonly env: Readonly<Record<string, string>>;
  }[];
  readonly native: Readonly<Record<string, unknown>>;
  readonly secrets: readonly string[];
  readonly sandboxEnv: readonly {
    readonly variable: string;
    readonly secret: string;
  }[];
}

/** The harness, harness profile, model and effort a session runs on in place of its base run's. */
export interface AssistRunsOn {
  readonly harness: string;
  readonly profile: AssistProfile;
  readonly model: string;
  readonly effort: string;
}

/** What the session is for, named by the context that orders it: `<context>.<name>`, such as `replays.change-judge`. */
type PurposeName = string;

export interface AssistOrder {
  readonly workspaceId: string;
  readonly purpose: PurposeName;
  /** Unique per workspace and purpose. The same key reports the same session; a new key orders a new one. */
  readonly key: string;
  /** The run whose placement and working copy the session takes, and its harness, model and effort unless `runsOn` names them. */
  readonly basedOnRun: string;
  /**
   * The harness, harness profile, model and effort to run on in place of the base run's, so the session does not
   * depend on what the run it is based on ran on. Absent: the base run's.
   */
  readonly runsOn?: AssistRunsOn;
  readonly briefing: string;
  readonly files: Readonly<Record<string, string>>;
  /** JSON Schema the result must match. Stored with the session and checked when the result is submitted. */
  readonly resultSchema: JsonObject;
}

/** Names a session that was ordered, as its order did. */
export type OrderedSession = Pick<
  AssistOrder,
  'workspaceId' | 'purpose' | 'key'
>;

export interface AssistSessionStatesPort {
  /** What became of a session ordered under this key, or null when none was. It never orders one. */
  stateOf(ordered: OrderedSession): Promise<AssistState | null>;
}

export interface AssistSessionsPort {
  /** Orders the session the first time a (workspace, purpose, key) is seen; afterwards reports its state. */
  request(order: AssistOrder): Promise<AssistState>;
}

/**
 * What became of a session that was to be taken back: none of it is left to run, so no result comes; a runner took it,
 * or its result came; or its run is still to be queued, so ask again later.
 */
export type Withdrawal = 'withdrawn' | 'under-way' | 'not-queued-yet';

/** For a context that may need a session it ordered no more. */
export interface AssistWithdrawalsPort {
  /** Cancels the run of the session while no runner ever took it. */
  withdraw(ordered: OrderedSession): Promise<Withdrawal>;
}

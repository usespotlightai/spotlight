import type {
  JudgedHandover,
  JudgedHunk,
  JudgedStationRound,
  JudgedStep,
} from '@replays/domain/services/judge-evidence';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export const JUDGED_RUNS = Symbol('REPLAYS_JUDGED_RUNS');

export interface JudgedRun {
  readonly title: string;
  readonly description: string | null;
  readonly taskBranch: string | null;
  readonly baseBranch: string | null;
  readonly steps: readonly JudgedStep[];
  readonly hunks: readonly JudgedHunk[];
  readonly blockedTools: readonly string[];
  /** A replay's run, in a sandbox; false for the work a station did on the task itself. */
  readonly replayed: boolean;
  /** The note the run handed its task over with, where it handed one over itself; never for a replay. */
  readonly handover: JudgedHandover | null;
  /** Whether the run made a change of its own: a commit, or a file it edited in its checkouts; null where unknown. */
  readonly ownChange: boolean | null;
  /** Round 2 and on of the task at the station; null for its first. */
  readonly stationRound: JudgedStationRound | null;
}

export interface JudgedRunsPort {
  of(runId: RunId): Promise<JudgedRun | null>;
}

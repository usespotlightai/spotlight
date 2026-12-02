import type {
  JudgedHunk,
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
}

export interface JudgedRunsPort {
  of(runId: RunId): Promise<JudgedRun | null>;
}

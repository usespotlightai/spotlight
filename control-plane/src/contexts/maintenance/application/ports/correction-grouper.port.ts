import type { SessionCharge } from '@maintenance/domain/aggregates/grouping-spend.aggregate';
import type { OutsideCause } from '@maintenance/domain/services/outside-cause';
import type { CorrectionClassification } from '@maintenance/domain/value-objects/correction-classification.vo';
import type { CorrectionSource } from '@maintenance/domain/value-objects/correction-source';
import type { PatternConcern } from '@maintenance/domain/value-objects/pattern-concern';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const CORRECTION_GROUPER = Symbol('CORRECTION_GROUPER');

export interface GroupedCorrection {
  readonly id: string;
  readonly source: CorrectionSource;
  readonly text: string | null;
  readonly place: string | null;
  readonly commits: { readonly before: string; readonly after: string } | null;
  // Why part of it is no mistake of the agent, as when the base moved after the agent's run started.
  readonly outside: OutsideCause | null;
}

export interface PatternExample {
  readonly source: CorrectionSource;
  readonly text: string | null;
  readonly place: string | null;
}

interface KnownPattern {
  readonly key: string;
  readonly summary: string;
  readonly type: string;
  readonly concerns: PatternConcern;
  readonly examples: readonly PatternExample[];
  // Whether a correction of this task already counts toward it.
  readonly onThisTask?: boolean;
}

export interface SameMistake {
  readonly key: string;
  readonly into: string;
  // Why the two are the same mistake, in a few words, when the grouper said.
  readonly why?: string | null;
}

export interface GroupingRequest {
  readonly workspaceId: WorkspaceId;
  readonly taskId: TaskId;
  readonly round: number;
  readonly basedOnRun: RunId;
  readonly taskTitle: string;
  readonly corrections: readonly GroupedCorrection[];
  readonly patterns: readonly KnownPattern[];
}

export type Grouping =
  | { readonly status: 'waiting' }
  | {
      readonly status: 'failed';
      readonly reason: string;
      readonly charge: SessionCharge;
    }
  | {
      readonly status: 'grouped';
      readonly classifications: ReadonlyMap<string, CorrectionClassification>;
      readonly sameMistakes: readonly SameMistake[];
      readonly charge: SessionCharge;
    };

export interface GroupingRound {
  readonly taskId: TaskId;
  readonly round: number;
}

export interface CorrectionGrouperPort {
  group(request: GroupingRequest): Promise<Grouping>;
  roundOf(session: { purpose: string; key: string }): GroupingRound | null;
}

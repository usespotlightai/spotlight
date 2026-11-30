import type { UsageSettling } from '@maintenance/domain/aggregates/pattern.aggregate';
import {
  everyRunCountsAt,
  type RunsSettleWindow,
} from '@maintenance/domain/value-objects/usage-detector';
import type { UsageFinding } from '@maintenance/domain/value-objects/usage-finding.vo';
import type {
  UsageRun,
  UsageRunsKept,
  UsageStation,
} from '@maintenance/domain/value-objects/usage-run';

export interface SettleScope {
  readonly onAnyConfig: boolean;
  readonly otherThan: string | null;
}

interface SettleRead {
  readonly runs: number;
  readonly cap: number;
}

interface DetectionRead {
  readonly kept: UsageRunsKept;
  readonly settle: SettleRead;

  latest(baselineRuns: number): number;
}

export interface UsageDetection {
  readonly read: DetectionRead;

  findings(input: {
    station: UsageStation;
    runs: readonly UsageRun[];
    baselineRuns: number;
    now: Date;
  }): readonly UsageFinding[];

  settling(input: {
    station: UsageStation;
    afterFix: readonly UsageRun[];
    finding: UsageFinding;
    scope: SettleScope | null;
  }): UsageSettling;

  removed(input: { finding: UsageFinding; newest: UsageRun }): boolean;
}

export const settleScopeOf = (input: {
  window: RunsSettleWindow;
  finding: UsageFinding;
  fixingSince: Date;
  now: Date;
}): SettleScope | null => {
  const { agentFingerprint } = input.finding;

  if (
    input.now.getTime() >=
    everyRunCountsAt(input.window, input.fixingSince).getTime()
  ) {
    return { onAnyConfig: true, otherThan: null };
  }

  return agentFingerprint === null
    ? null
    : { onAnyConfig: false, otherThan: agentFingerprint };
};

export const inStartOrder = <Run extends UsageRun>(
  runs: readonly Run[],
): Run[] =>
  [...runs].sort(
    (a, b) =>
      a.beganAt.getTime() - b.beganAt.getTime() ||
      a.runId.value.localeCompare(b.runId.value),
  );

export const tasksOf = (runs: readonly UsageRun[]): number =>
  new Set(runs.map((each) => each.taskId.value)).size;

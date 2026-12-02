import type { UsageSettling } from '@maintenance/domain/aggregates/pattern.aggregate';
import {
  everyRunCountsAt,
  type RunsSettleWindow,
} from '@maintenance/domain/value-objects/usage-detector';
import type { UsageFinding } from '@maintenance/domain/value-objects/usage-finding.vo';
import type {
  UnlabelledUsageRuns,
  UsageRun,
  UsageRunsKept,
  UsageStation,
} from '@maintenance/domain/value-objects/usage-run';
import type { UsageSettlingProgress } from '@maintenance/domain/value-objects/usage-settling';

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
  readonly unlabelled?: UnlabelledUsageRuns;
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

export const settleWindowOf = <Run extends UsageRun>(
  runs: readonly Run[],
  size: { readonly runs: number; readonly tasks: number },
): Run[] | null => {
  const tasks = new Set<string>();

  for (const [index, each] of runs.entries()) {
    tasks.add(each.taskId.value);

    if (index + 1 >= size.runs && tasks.size >= size.tasks) {
      return runs.slice(0, index + 1);
    }
  }

  return null;
};

export const settleWaitingOf = (
  qualifying: number,
  settleRuns: number,
  scope: SettleScope | null,
): UsageSettlingProgress => {
  if (scope === null) {
    return { runs: 0, tasks: null, waitingFor: 'time' };
  }

  if (qualifying >= settleRuns) {
    return { runs: settleRuns, tasks: null, waitingFor: 'another-task' };
  }

  return {
    runs: qualifying,
    tasks: null,
    waitingFor: scope.onAnyConfig ? 'runs' : 'runs-on-new-config',
  };
};

export const onSettleScope = <Run extends UsageRun>(
  runs: readonly Run[],
  scope: SettleScope,
): Run[] =>
  runs.filter(
    (each) =>
      scope.otherThan === null ||
      (each.agentFingerprint !== null &&
        each.agentFingerprint !== scope.otherThan),
  );

export const agentConfigOf = (
  runs: readonly { readonly agentFingerprint: string | null }[],
): string | null => {
  const counts = new Map<string, { count: number; last: number }>();

  runs.forEach((each, index) => {
    if (each.agentFingerprint !== null) {
      const seen = counts.get(each.agentFingerprint);
      counts.set(each.agentFingerprint, {
        count: (seen?.count ?? 0) + 1,
        last: index,
      });
    }
  });

  let most: { fingerprint: string; count: number; last: number } | null = null;

  for (const [fingerprint, seen] of counts) {
    if (
      most === null ||
      seen.count > most.count ||
      (seen.count === most.count && seen.last > most.last)
    ) {
      most = { fingerprint, ...seen };
    }
  }

  return most?.fingerprint ?? null;
};

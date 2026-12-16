import type { UsageSettling } from '@maintenance/domain/aggregates/pattern.aggregate';
import {
  everyRunCountsAt,
  type RunsSettleWindow,
} from '@maintenance/domain/value-objects/usage-detector';
import type { UsageFinding } from '@maintenance/domain/value-objects/usage-finding.vo';
import type {
  UndecidedUsageRuns,
  UsageRun,
  UsageRunsKept,
  UsageStation,
} from '@maintenance/domain/value-objects/usage-run';
import type { UsageSettlingProgress } from '@maintenance/domain/value-objects/usage-settling';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

export interface SettleScope {
  readonly onAnyConfig: boolean;
  readonly otherThan: string | null;
  // The runs that count ran on this station config: a config change's own.
  readonly on: string | null;
  // The runs that count began after this; null when only their config tells.
  readonly after: Date | null;
}

// A fix by its search's config change: the config fingerprint it proposed, null on one merged before Spotlight kept it. tookEffectAt: when the first run on that config began, or without it, the first run since the merge on another config than the one the pattern was found on; null while none did.
export interface SettlingConfigChange {
  readonly fingerprint: string | null;
  readonly tookEffectAt: Date | null;
}

interface SettleRead {
  readonly runs: number;
  readonly cap: number;
}

interface DetectionRead {
  readonly kept: UsageRunsKept;
  readonly undecided?: UndecidedUsageRuns;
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

// Which runs since the fix count. A config change whose fingerprint is known shows only on runs of that config, with no time cutoff: the merge time is GitHub's and the runs' times are the control plane's, which may differ (R11-P1-73). With none, a fix by a config change shows only once it took effect: until a run on another config than the one the pattern was found on, only such runs count, however long ago the change merged (R11-P3-50). The bound then counts from when it took effect, and only the runs from then on, so that a later run on the found config counts as the change rolled back. Any other fix counts every run since it once the bound passes, since it may leave the config as it was.
export const settleScopeOf = (input: {
  window: RunsSettleWindow;
  finding: UsageFinding;
  fixingSince: Date;
  now: Date;
  configChange: SettlingConfigChange | null;
}): SettleScope | null => {
  const { agentFingerprint } = input.finding;
  const { fixingSince, configChange } = input;
  const onNewConfig = (otherThan: string): SettleScope => ({
    onAnyConfig: false,
    otherThan,
    on: null,
    after: fixingSince,
  });

  if (configChange !== null && nonEmpty(configChange.fingerprint)) {
    return {
      onAnyConfig: false,
      otherThan: null,
      on: configChange.fingerprint,
      after: null,
    };
  }

  if (configChange !== null && agentFingerprint !== null) {
    const { tookEffectAt } = configChange;

    return tookEffectAt !== null &&
      input.now.getTime() >=
        everyRunCountsAt(input.window, tookEffectAt).getTime()
      ? {
          onAnyConfig: true,
          otherThan: null,
          on: null,
          after: new Date(tookEffectAt.getTime() - 1),
        }
      : onNewConfig(agentFingerprint);
  }

  if (
    input.now.getTime() >= everyRunCountsAt(input.window, fixingSince).getTime()
  ) {
    return {
      onAnyConfig: true,
      otherThan: null,
      on: null,
      after: fixingSince,
    };
  }

  return agentFingerprint === null ? null : onNewConfig(agentFingerprint);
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

// The station's newest run no longer has what the finding names, such as an unused tool the fix removed: runs that still had it came before the live config, so they cannot show that the fix failed, and the live config settles the pattern.
export const settledOnLiveConfig = (input: {
  detection: UsageDetection;
  settling: UsageSettling;
  newest: UsageRun | undefined;
}): UsageSettling =>
  input.settling.kind === 'over' &&
  input.newest !== undefined &&
  input.detection.removed({
    finding: input.settling.finding,
    newest: input.newest,
  })
    ? { kind: 'under' }
    : input.settling;

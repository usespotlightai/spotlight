import type { CeilingRaiseDto } from '@replays/application/dto/ceiling-raise.dto';
import type {
  RunUsageChangeDto,
  RunUsageDto,
} from '@replays/application/dto/replay-checks.dto';
import type {
  GainEstimateDto,
  MoneyDto,
  OracleReadingDto,
  RateIntervalDto,
  SetHealthDto,
  SetNoiseDto,
} from '@replays/application/dto/replays.dto';
import { ceilingRaiseFailedText } from '@replays/application/rendering/ceiling-raise-failed.text';
import type { ConfigPullRequest } from '@replays/domain/aggregates/config-pull-request.aggregate';
import type { RateInterval } from '@replays/domain/services/bootstrap';
import { type GainEstimate } from '@replays/domain/services/gain-estimate';
import type {
  RunUsageChange,
  RunUsageMeans,
} from '@replays/domain/services/replay-results';
import {
  JUDGE_UNSTABLE_BELOW,
  type OracleReading,
  type SetHealth,
} from '@replays/domain/services/set-health';
import type { SetNoiseReading } from '@replays/domain/services/set-noise';
import type { CeilingRaise } from '@replays/domain/value-objects/ceiling-raise.vo';
import type { Money } from '@replays/domain/value-objects/money.vo';

export const moneyView = (money: Money): MoneyDto => ({
  amount: money.amount,
  currency: money.currency,
});

// raises: the station's pull requests raising a ceiling, oldest first.
export const ceilingRaiseView = (
  raise: CeilingRaise | null,
  raises: readonly ConfigPullRequest[] = [],
): CeilingRaiseDto | null => {
  if (!raise) {
    return null;
  }

  const proposed = raises.find((each) => each.raisesWhileOpen(raise.ceiling));
  const last = [...raises]
    .reverse()
    .find((each) => each.ceilingRaise?.ceiling === raise.ceiling);

  return {
    ceiling: raise.ceiling,
    to: moneyView(raise.to),
    proposed: proposed ? { url: proposed.url?.value ?? null } : null,
    failed:
      !proposed && last?.current === 'failed'
        ? ceilingRaiseFailedText(last.reason)
        : null,
  };
};

export const usageView = (usage: RunUsageMeans): RunUsageDto => ({
  runs: usage.runs,
  pricedRuns: usage.pricedRuns,
  totalCost: usage.totalCost && moneyView(usage.totalCost),
  meteredCost: usage.meteredCost && moneyView(usage.meteredCost),
  tokens: usage.tokens,
  ms: usage.ms,
});

export const usageChangeView = (change: RunUsageChange): RunUsageChangeDto => ({
  totalCost: change.totalCost && { ...change.totalCost },
  meteredCost: change.meteredCost && { ...change.meteredCost },
  tokens: change.tokens,
  ms: change.ms,
});

export const intervalView = (
  interval: RateInterval | null,
): RateIntervalDto | null =>
  interval && { rate: interval.rate, low: interval.low, high: interval.high };

export const gainView = (gain: GainEstimate | null): GainEstimateDto | null =>
  gain && {
    gain: gain.gain,
    low: gain.low,
    high: gain.high,
    significance: gain.significance,
    minGain: gain.minGain,
    tasks: gain.tasks,
  };

const noiseView = (noise: SetNoiseReading | null): SetNoiseDto | null =>
  noise && {
    replayId: noise.replayId.value,
    fingerprint: noise.fingerprint.value,
    repeats: noise.repeats,
    perRepeat: [...noise.perRepeat],
    spread: noise.spread,
    flippedTasks: [...noise.flippedTasks],
    measuredAt: noise.measuredAt.toISOString(),
    noisyInOneRepeat: noise.noisyInOneRepeat,
  };

export const oracleView = (oracle: OracleReading): OracleReadingDto => ({
  replayId: oracle.replayId.value,
  candidateId: oracle.candidateId.value,
  repeats: oracle.repeats,
  state: oracle.state,
  referenceReplayId: oracle.referenceReplayId?.value ?? null,
  referenceState: oracle.referenceState,
  answered: oracle.answered,
  live: oracle.live,
  withAnswer: oracle.withAnswer,
  gain: gainView(oracle.gain),
  roomToImprove: oracle.roomToImprove,
});

export const healthView = (health: SetHealth): SetHealthDto => {
  const { saturation, judge, checks, oracle } = health;

  return {
    noise: noiseView(health.noise),
    saturation: saturation && {
      replayId: saturation.replayId.value,
      rate: saturation.rate,
      interval: intervalView(saturation.interval),
      saturated: saturation.saturated,
      measuredAt: saturation.measuredAt.toISOString(),
    },
    judge: judge && {
      replayId: judge.replayId.value,
      compared: judge.compared,
      agreed: judge.agreed,
      pending: judge.pending,
      agreement: judge.agreement,
      unstable: judge.unstable,
      unread: judge.unread,
      unstableBelow: JUDGE_UNSTABLE_BELOW,
    },
    checks: checks && {
      replayId: checks.replayId.value,
      rechecked: checks.rechecked,
      pending: checks.pending,
      flaky: checks.flaky.map((each) => ({
        taskId: each.taskId.value,
        originalRunId: each.original.value,
        runId: each.run.value,
        first: each.first,
        recheck: each.recheck,
      })),
    },
    oracle: oracle && oracleView(oracle),
  };
};

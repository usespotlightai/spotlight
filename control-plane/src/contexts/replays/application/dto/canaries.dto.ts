import type { Canary } from '@replays/domain/aggregates/canary.aggregate';
import type { ConfigPullRequest } from '@replays/domain/aggregates/config-pull-request.aggregate';
import type {
  CanaryDecision,
  GuardReading,
} from '@replays/domain/services/canary-reading';

export interface CanaryGuardDto {
  readonly guard: GuardReading['guard'];
  readonly live: { readonly count: number; readonly of: number };
  readonly variant: { readonly count: number; readonly of: number };
  readonly difference: number;
  readonly lower: number;
  readonly upper: number;
  readonly upperAtEnd: number;
}

export interface CanaryArmDto {
  readonly runs: number;
  readonly settled: number;
  readonly costed: number;
  readonly spent: number;
}

export interface CanaryPullRequestDto {
  readonly url: string;
  readonly number: number;
}

export interface CanaryDto {
  readonly canaryId: string;
  readonly lineId: string;
  readonly stationId: string;
  readonly pullRequestId: string;
  readonly pullRequest: CanaryPullRequestDto | null;
  readonly searchId: string;
  readonly state: string;
  readonly aim: string;
  readonly share: number;
  readonly margin: number;
  readonly harmMargin: number;
  readonly alpha: number;
  readonly decidableBy: string;
  readonly onPass: string;
  readonly ceiling: number;
  readonly currency: string;
  readonly approvedBy: string;
  readonly startedAt: string;
  readonly endsAt: string;
  readonly endedAt: string | null;
  readonly ending: string | null;
  readonly confidence: string | null;
  readonly readAt: string | null;
  readonly live: CanaryArmDto | null;
  readonly variant: CanaryArmDto | null;
  readonly extraCost: number | null;
  readonly extraCostAtLeast: number | null;
  readonly guards: readonly CanaryGuardDto[];
  readonly patternFrom: string | null;
  readonly decision: CanaryDecision['kind'] | null;
}

const pullRequestOf = (
  pullRequest: ConfigPullRequest | null,
): CanaryPullRequestDto | null =>
  pullRequest?.url && pullRequest.number !== null
    ? { url: pullRequest.url.value, number: pullRequest.number }
    : null;

export const canaryDtoOf = (
  canary: Canary,
  pullRequest: ConfigPullRequest | null,
): CanaryDto => {
  const { reading, plan, approval, end } = canary;

  return {
    canaryId: canary.id.value,
    lineId: canary.station.lineId.value,
    stationId: canary.station.stationId.value,
    pullRequestId: canary.pullRequestId.value,
    pullRequest: pullRequestOf(pullRequest),
    searchId: canary.searchId.value,
    state: canary.current,
    aim: plan.aim,
    share: plan.share,
    margin: plan.margin,
    harmMargin: plan.harmMargin,
    alpha: plan.alpha,
    decidableBy: plan.decidableBy.toISOString(),
    onPass: plan.onPass,
    ceiling: plan.ceiling,
    currency: plan.currency,
    approvedBy:
      approval.by === 'person'
        ? `person:${approval.userId.value}`
        : approval.by === 'review'
          ? `review:${approval.login}`
          : 'spotlight',
    startedAt: canary.startedAt.toISOString(),
    endsAt: plan.endsAt.toISOString(),
    endedAt: end?.at.toISOString() ?? null,
    ending: end?.because ?? null,
    confidence: canary.confidence,
    readAt: canary.readAt?.toISOString() ?? null,
    live: reading?.live ?? null,
    variant: reading?.variant ?? null,
    extraCost: reading?.extraCost ?? null,
    extraCostAtLeast: reading?.extraCostAtLeast ?? null,
    guards: reading?.guards ?? [],
    patternFrom: reading?.patternFrom ?? null,
    decision: reading?.decision.kind ?? null,
  };
};

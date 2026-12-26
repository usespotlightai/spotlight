import type { CanaryGuardResponseDto, CanaryResponseDto } from '@/lib/api';
import { formatDate } from '@/lib/date-format';
import { t } from '@/lib/i18n';
import { spentIn } from '@/lib/inbox';

type Guard = CanaryGuardResponseDto['guard'];
type State = CanaryResponseDto['state'];
type Ending = NonNullable<CanaryResponseDto['ending']>;
type PatternSource = NonNullable<CanaryResponseDto['patternFrom']>;

export type Standing = 'no-worse' | 'worse' | 'open';

const GUARDS: Readonly<Record<Guard, string>> = {
  'sent-back-or-held': t('stations.canary.guard.sentBackOrHeld'),
  'check-failed': t('stations.canary.guard.checkFailed'),
  pattern: t('stations.canary.guard.pattern'),
};

const PATTERN_GUARDS: Readonly<Record<PatternSource, string>> = {
  signal: t('stations.canary.patternBySignal'),
  corrections: t('stations.canary.patternByCorrections'),
};

const STATES: Readonly<Record<State, string>> = {
  running: t('stations.canary.state.running'),
  passed: t('stations.canary.state.passed'),
  failed: t('stations.canary.state.failed'),
  inconclusive: t('stations.canary.state.inconclusive'),
  stopped: t('stations.canary.state.stopped'),
};

const ENDINGS: Readonly<Record<Ending, string>> = {
  'no-worse': t('stations.canary.ending.noWorse'),
  improved: t('stations.canary.ending.improved'),
  'likely-improved': t('stations.canary.ending.likelyImproved'),
  'pattern-unclear': t('stations.canary.ending.patternUnclear'),
  worse: t('stations.canary.ending.worse'),
  costlier: t('stations.canary.ending.costlier'),
  'window-ended': t('stations.canary.ending.windowEnded'),
  'stopped-by-person': t('stations.canary.ending.stoppedByPerson'),
  'pull-request-merged': t('stations.canary.ending.pullRequestMerged'),
  'pull-request-closed': t('stations.canary.ending.pullRequestClosed'),
  'live-changed': t('stations.canary.ending.liveChanged'),
  'canary-off': t('stations.canary.ending.canaryOff'),
};

const SAYS_CONFIDENCE: readonly Ending[] = ['improved', 'likely-improved'];

const CONFIDENCE: Readonly<
  Record<NonNullable<CanaryResponseDto['confidence']>, string>
> = {
  high: t('stations.canary.confidenceHigh'),
  medium: t('stations.canary.confidenceMedium'),
};

const AIMS: Readonly<Record<CanaryResponseDto['aim'], string>> = {
  pattern: t('stations.canary.aimPattern'),
  'no-worse': t('stations.canary.aimNoWorse'),
};

const ON_PASS: Readonly<Record<CanaryResponseDto['onPass'], string>> = {
  suggest: t('stations.canary.onPassSuggest'),
  merge: t('stations.canary.onPassMerge'),
};

const STANDINGS: Readonly<Record<Standing, string>> = {
  'no-worse': t('stations.canary.standing.noWorse'),
  worse: t('stations.canary.standing.worse'),
  open: t('stations.canary.standing.open'),
};

const DAY_MS = 24 * 60 * 60_000;

const DAY = { month: 'short', day: 'numeric' } as const;

const dayOf = (at: string): string => formatDate(new Date(at), DAY);

export const guardLabel = (
  guard: CanaryGuardResponseDto,
  patternFrom: CanaryResponseDto['patternFrom'],
): string =>
  guard.guard === 'pattern' && patternFrom !== null
    ? PATTERN_GUARDS[patternFrom]
    : GUARDS[guard.guard];

export const latestCanaryOf = (
  canaries: readonly CanaryResponseDto[],
  stationId: string,
): CanaryResponseDto | undefined =>
  canaries
    .filter((canary) => canary.stationId === stationId)
    .reduce<CanaryResponseDto | undefined>(
      (latest, canary) =>
        latest === undefined || canary.startedAt > latest.startedAt
          ? canary
          : latest,
      undefined,
    );

const percent = (share: number): string => `${Math.round(share * 100)}%`;

export const rateOf = (count: { count: number; of: number }): string =>
  count.of === 0
    ? '–'
    : t('stations.canary.percentOfTotal', {
        percent: percent(count.count / count.of),
        total: count.of,
      });

export const guardStanding = (
  guard: CanaryGuardResponseDto,
  margin: number,
): Standing => {
  if (guard.upper < margin) {
    return 'no-worse';
  }

  return guard.lower > margin ? 'worse' : 'open';
};

export const standingLabel = (
  guard: CanaryGuardResponseDto,
  canary: CanaryResponseDto,
): string => {
  const standing = guardStanding(guard, canary.margin);

  return standing === 'open' && canary.state !== 'running'
    ? t('stations.canary.notDecided')
    : STANDINGS[standing];
};

export const standingHeading = (canary: CanaryResponseDto): string =>
  canary.state === 'running'
    ? t('stations.canary.soFar')
    : t('stations.canary.result');

const pointsOf = (rate: number): number => Math.round(rate * 1000) / 10;

export const signedPoints = (difference: number): string => {
  const points = pointsOf(difference);

  if (points < 0) {
    return t('stations.canary.pointsDown', { points: Math.abs(points) });
  }

  return points > 0
    ? t('stations.canary.pointsUp', { points })
    : t('stations.canary.pointsUnchanged', { points });
};

export const changeNote = (canary: CanaryResponseDto): string =>
  t('stations.canary.changeHint', {
    margin: pointsOf(canary.margin),
  });

const soFarOf = (canary: CanaryResponseDto): string => {
  const standings = canary.guards.map((guard) =>
    guardStanding(guard, canary.margin),
  );

  if (standings.length === 0) {
    return t('stations.canary.noSettledRuns');
  }
  if (standings.includes('worse')) {
    return t('stations.canary.someGuardWorse');
  }

  return standings.every((standing) => standing === 'no-worse')
    ? t('stations.canary.everyGuardNoWorse')
    : t('stations.canary.noGuardWorse');
};

const daysBetween = (from: string, to: string): number =>
  Math.max(
    1,
    Math.round((new Date(to).getTime() - new Date(from).getTime()) / DAY_MS),
  );

export type CanaryVerdict = {
  readonly headline: string;
  readonly detail: string;
};

export const canaryVerdict = (canary: CanaryResponseDto): CanaryVerdict => {
  const state = STATES[canary.state];
  const share = percent(canary.share);

  if (canary.state === 'running' || canary.endedAt === null) {
    return {
      headline: t('stations.canary.stateOnShare', { state, share }),
      detail: t('stations.canary.progressDecidableBy', {
        progress: soFarOf(canary),
        decidableBy: dayOf(canary.decidableBy),
      }),
    };
  }

  const ending = canary.ending === null ? null : ENDINGS[canary.ending];
  const confidence =
    canary.confidence === null ||
    (canary.ending !== null && SAYS_CONFIDENCE.includes(canary.ending))
      ? null
      : CONFIDENCE[canary.confidence];

  return {
    headline: t('stations.canary.endedAfterDays', {
      state,
      endedAt: dayOf(canary.endedAt),
      count: daysBetween(canary.startedAt, canary.endedAt),
      share,
    }),
    detail: [ending, confidence].filter((each) => each !== null).join(' '),
  };
};

export const spendLine = (canary: CanaryResponseDto): string | null => {
  if (canary.extraCost === null) {
    return null;
  }

  const money = (amount: number) => spentIn(amount, canary.currency);
  const spend = {
    extraCost: money(canary.extraCost),
    ceiling: money(canary.ceiling),
  };

  return canary.extraCostAtLeast === null
    ? t('stations.canary.extraSpend', spend)
    : t('stations.canary.extraSpendAtLeast', {
        ...spend,
        atLeast: money(canary.extraCostAtLeast),
      });
};

const approverOf = (approvedBy: string): string => {
  if (approvedBy === 'spotlight') {
    return t('stations.canary.startedBySpotlight');
  }

  return approvedBy.startsWith('review:')
    ? t('stations.canary.approvedOnGithub', {
        reviewer: approvedBy.slice('review:'.length),
      })
    : t('stations.canary.approvedInSpotlight');
};

export const canaryTerms = (canary: CanaryResponseDto): string =>
  [
    AIMS[canary.aim],
    ON_PASS[canary.onPass],
    approverOf(canary.approvedBy),
  ].join(' ');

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
  'sent-back-or-held': t('stations.canary.sentBackHeldOrFailed'),
  'check-failed': t('stations.canary.failedChecks'),
  pattern: t('stations.canary.showedThePattern'),
};

const PATTERN_GUARDS: Readonly<Record<PatternSource, string>> = {
  signal: t('stations.canary.showedThePatternByItsSignal'),
  corrections: t('stations.canary.showedThePatternByCorrections'),
};

const STATES: Readonly<Record<State, string>> = {
  running: t('stations.canary.running'),
  passed: t('stations.canary.passed'),
  failed: t('stations.canary.failed'),
  inconclusive: t('stations.canary.endedWithoutAnAnswer'),
  stopped: t('stations.canary.stopped'),
};

const ENDINGS: Readonly<Record<Ending, string>> = {
  'no-worse': t('stations.canary.theNewConfigDidNo'),
  improved: t('stations.canary.thePatternWentDownOn'),
  'likely-improved': t('stations.canary.thePatternWentDownOnThe'),
  'pattern-unclear': t('stations.canary.theWindowEndedBeforeThe'),
  worse: t('stations.canary.theNewConfigDidWorse'),
  costlier: t('stations.canary.theNewConfigCostMore'),
  'window-ended': t('stations.canary.theWindowRanOutBefore'),
  'stopped-by-person': t('stations.canary.aPersonStoppedIt'),
  'pull-request-merged': t('stations.canary.itsPullRequestMerged'),
  'pull-request-closed': t('stations.canary.itsPullRequestClosed'),
  'live-changed': t('stations.canary.theStationsLiveConfigChanged'),
  'canary-off': t('stations.canary.theLinesCanaryWasSwitched'),
};

const SAYS_CONFIDENCE: readonly Ending[] = ['improved', 'likely-improved'];

const CONFIDENCE: Readonly<
  Record<NonNullable<CanaryResponseDto['confidence']>, string>
> = {
  high: t('stations.canary.confidenceIsHigh'),
  medium: t('stations.canary.confidenceIsMedium'),
};

const AIMS: Readonly<Record<CanaryResponseDto['aim'], string>> = {
  pattern: t('stations.canary.toPassThePatternMust'),
  'no-worse': t('stations.canary.toPassEveryGuardMust'),
};

const ON_PASS: Readonly<Record<CanaryResponseDto['onPass'], string>> = {
  suggest: t('stations.canary.onAPassSpotlightSuggests'),
  merge: t('stations.canary.onAPassSpotlightMerges'),
};

const STANDINGS: Readonly<Record<Standing, string>> = {
  'no-worse': t('stations.canary.noWorse'),
  worse: t('stations.canary.worse'),
  open: t('stations.canary.notClearYet'),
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
    : t('stations.canary.percentOfOf', {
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
    return t('stations.canary.minusPoints', { points: Math.abs(points) });
  }

  return points > 0
    ? t('stations.canary.plusPoints', { points })
    : t('stations.canary.noPoints', { points });
};

export const changeNote = (canary: CanaryResponseDto): string =>
  t('stations.canary.theNewConfigsRateMinus', {
    margin: pointsOf(canary.margin),
  });

const soFarOf = (canary: CanaryResponseDto): string => {
  const standings = canary.guards.map((guard) =>
    guardStanding(guard, canary.margin),
  );

  if (standings.length === 0) {
    return t('stations.canary.noRunsHaveSettledYet');
  }
  if (standings.includes('worse')) {
    return t('stations.canary.aGuardIsWorseThan');
  }

  return standings.every((standing) => standing === 'no-worse')
    ? t('stations.canary.everyGuardIsNoWorse')
    : t('stations.canary.noGuardIsWorseThan');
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
      headline: t('stations.canary.stateOnShareOfTasks', { state, share }),
      detail: t('stations.canary.canaryItShouldDecideBy', {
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
    ? t('stations.canary.extraSpendOnTheNew', spend)
    : t('stations.canary.extraSpendAtLeast', {
        ...spend,
        atLeast: money(canary.extraCostAtLeast),
      });
};

const approverOf = (approvedBy: string): string => {
  if (approvedBy === 'spotlight') {
    return t('stations.canary.spotlightStartedItBecauseNo');
  }

  return approvedBy.startsWith('review:')
    ? t('stations.canary.approvedByValueOnGitHub', {
        reviewer: approvedBy.slice('review:'.length),
      })
    : t('stations.canary.approvedByAPersonIn');
};

export const canaryTerms = (canary: CanaryResponseDto): string =>
  [
    AIMS[canary.aim],
    ON_PASS[canary.onPass],
    approverOf(canary.approvedBy),
  ].join(' ');

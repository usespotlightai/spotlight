import type { CanaryGuardResponseDto, CanaryResponseDto } from '@/lib/api';
import { formatDate } from '@/lib/date-format';
import { spentIn } from '@/lib/inbox';

type Guard = CanaryGuardResponseDto['guard'];
type State = CanaryResponseDto['state'];
type Ending = NonNullable<CanaryResponseDto['ending']>;
type PatternSource = NonNullable<CanaryResponseDto['patternFrom']>;

export type Standing = 'no-worse' | 'worse' | 'open';

const GUARDS: Readonly<Record<Guard, string>> = {
  'sent-back-or-held': 'Sent back, held or failed',
  'check-failed': 'Failed checks',
  pattern: 'Showed the pattern',
};

const PATTERN_SOURCES: Readonly<Record<PatternSource, string>> = {
  signal: 'by its signal',
  corrections: 'by corrections',
};

const STATES: Readonly<Record<State, string>> = {
  running: 'Running',
  passed: 'Passed',
  failed: 'Failed',
  inconclusive: 'Ended without an answer',
  stopped: 'Stopped',
};

const ENDINGS: Readonly<Record<Ending, string>> = {
  'no-worse': 'The new config did no worse than live on every guard.',
  improved: 'The pattern went down on the new config, at high confidence.',
  'likely-improved':
    'The pattern went down on the new config, at medium confidence.',
  'pattern-unclear': 'The window ended before the pattern clearly went down.',
  worse: 'The new config did worse than live by more than the margin.',
  costlier: 'The new config cost more over live than its limit allows.',
  'window-ended': 'The window ran out before the comparison was clear.',
  'stopped-by-person': 'A person stopped it.',
  'pull-request-merged': 'Its pull request merged.',
  'pull-request-closed': 'Its pull request closed.',
  'live-changed': 'The station’s live config changed.',
  'canary-off': 'The line’s canary was switched off.',
};

const SAYS_CONFIDENCE: readonly Ending[] = ['improved', 'likely-improved'];

const CONFIDENCE: Readonly<
  Record<NonNullable<CanaryResponseDto['confidence']>, string>
> = {
  high: 'Confidence is high.',
  medium: 'Confidence is medium.',
};

const AIMS: Readonly<Record<CanaryResponseDto['aim'], string>> = {
  pattern: 'To pass, the pattern must go down on the new config.',
  'no-worse': 'To pass, every guard must be no worse than live.',
};

const ON_PASS: Readonly<Record<CanaryResponseDto['onPass'], string>> = {
  suggest: 'On a pass, Spotlight suggests merging the pull request.',
  merge:
    'On a pass, Spotlight merges the pull request, unless the live config changed since.',
};

const STANDINGS: Readonly<Record<Standing, string>> = {
  'no-worse': 'No worse',
  worse: 'Worse',
  open: 'Not clear yet',
};

const DAY_MS = 24 * 60 * 60_000;

const DAY = { month: 'short', day: 'numeric' } as const;

const dayOf = (at: string): string => formatDate(new Date(at), DAY);

export const guardLabel = (
  guard: CanaryGuardResponseDto,
  patternFrom: CanaryResponseDto['patternFrom'],
): string =>
  guard.guard === 'pattern' && patternFrom !== null
    ? `${GUARDS.pattern}, ${PATTERN_SOURCES[patternFrom]}`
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
  count.of === 0 ? '–' : `${percent(count.count / count.of)} of ${count.of}`;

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
    ? 'Not decided'
    : STANDINGS[standing];
};

export const standingHeading = (canary: CanaryResponseDto): string =>
  canary.state === 'running' ? 'So far' : 'Result';

const pointsOf = (rate: number): number => Math.round(rate * 1000) / 10;

export const signedPoints = (difference: number): string => {
  const points = pointsOf(difference);

  if (points < 0) {
    return `−${Math.abs(points)} pts`;
  }

  return `${points > 0 ? '+' : ''}${points} pts`;
};

export const changeNote = (canary: CanaryResponseDto): string =>
  `The new config’s rate minus live’s, in percentage points. Lower is better. A guard is worse once it is surely more than ${pointsOf(canary.margin)} pts above live.`;

const soFarOf = (canary: CanaryResponseDto): string => {
  const standings = canary.guards.map((guard) =>
    guardStanding(guard, canary.margin),
  );

  if (standings.length === 0) {
    return 'No runs have settled yet.';
  }
  if (standings.includes('worse')) {
    return 'A guard is worse than live so far.';
  }

  return standings.every((standing) => standing === 'no-worse')
    ? 'Every guard is no worse than live so far.'
    : 'No guard is worse than live so far.';
};

const daysBetween = (from: string, to: string): string => {
  const days = Math.max(
    1,
    Math.round((new Date(to).getTime() - new Date(from).getTime()) / DAY_MS),
  );

  return days === 1 ? '1 day' : `${days} days`;
};

export type CanaryVerdict = {
  readonly headline: string;
  readonly detail: string;
};

export const canaryVerdict = (canary: CanaryResponseDto): CanaryVerdict => {
  const share = `on ${percent(canary.share)} of tasks`;

  if (canary.state === 'running' || canary.endedAt === null) {
    return {
      headline: `${STATES[canary.state]} ${share}`,
      detail: `${soFarOf(canary)} It should decide by ${dayOf(canary.decidableBy)}.`,
    };
  }

  const ending = canary.ending === null ? null : ENDINGS[canary.ending];
  const confidence =
    canary.confidence === null ||
    (canary.ending !== null && SAYS_CONFIDENCE.includes(canary.ending))
      ? null
      : CONFIDENCE[canary.confidence];

  return {
    headline: `${STATES[canary.state]} on ${dayOf(canary.endedAt)}, after ${daysBetween(canary.startedAt, canary.endedAt)} ${share}`,
    detail: [ending, confidence].filter((each) => each !== null).join(' '),
  };
};

export const spendLine = (canary: CanaryResponseDto): string | null => {
  if (canary.extraCost === null) {
    return null;
  }

  const money = (amount: number) => spentIn(amount, canary.currency);
  const atLeast =
    canary.extraCostAtLeast === null
      ? ''
      : `, at least ${money(canary.extraCostAtLeast)}`;

  return `Extra spend on the new config: about ${money(canary.extraCost)}${atLeast}. The limit is ${money(canary.ceiling)}.`;
};

const approverOf = (approvedBy: string): string => {
  if (approvedBy === 'spotlight') {
    return 'Spotlight started it, because no replay could test this change.';
  }

  return approvedBy.startsWith('review:')
    ? `Approved by ${approvedBy.slice('review:'.length)} on GitHub.`
    : 'Approved by a person in Spotlight.';
};

export const canaryTerms = (canary: CanaryResponseDto): string =>
  [
    AIMS[canary.aim],
    ON_PASS[canary.onPass],
    approverOf(canary.approvedBy),
  ].join(' ');

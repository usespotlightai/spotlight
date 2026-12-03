import type { CanaryGuardResponseDto, CanaryResponseDto } from '@/lib/api';

type Guard = CanaryGuardResponseDto['guard'];
type State = CanaryResponseDto['state'];
type Ending = NonNullable<CanaryResponseDto['ending']>;
type PatternSource = NonNullable<CanaryResponseDto['patternFrom']>;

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
  costlier: 'The new config cost more over live than its ceiling allows.',
  'window-ended': 'The window ran out before the comparison was clear.',
  'stopped-by-person': 'A person stopped it.',
  'pull-request-merged': 'Its pull request merged.',
  'pull-request-closed': 'Its pull request closed.',
  'live-changed': 'The station’s live config changed.',
  'canary-off': 'The line’s canary was switched off.',
};

export const guardLabel = (
  guard: CanaryGuardResponseDto,
  patternFrom: CanaryResponseDto['patternFrom'],
): string =>
  guard.guard === 'pattern' && patternFrom !== null
    ? `${GUARDS.pattern}, ${PATTERN_SOURCES[patternFrom]}`
    : GUARDS[guard.guard];

export const canaryStateLabel = (canary: CanaryResponseDto): string =>
  STATES[canary.state];

export const canaryEndingNote = (canary: CanaryResponseDto): string | null =>
  canary.ending === null ? null : ENDINGS[canary.ending];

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
): 'no-worse' | 'worse' | 'open' => {
  if (guard.upper < margin) {
    return 'no-worse';
  }

  return guard.lower > margin ? 'worse' : 'open';
};

export const shareLabel = (canary: CanaryResponseDto): string =>
  `${percent(canary.share)} of tasks`;

const pointsOf = (rate: number): number => Math.round(rate * 1000) / 10;

export const marginLabel = (canary: CanaryResponseDto): string =>
  `${pointsOf(canary.margin)} pts`;

export const signedPoints = (difference: number): string => {
  const points = pointsOf(difference);

  return `${points > 0 ? '+' : ''}${points} pts`;
};

const money = (amount: number): string => amount.toFixed(2);

export const spendLabel = (canary: CanaryResponseDto): string | null => {
  if (canary.extraCost === null) {
    return null;
  }

  const ceiling = `${money(canary.ceiling)} ${canary.currency}`;
  const estimate = `estimated ${money(canary.extraCost)}`;

  return canary.extraCostAtLeast === null
    ? `${estimate} of ${ceiling}`
    : `at least ${money(canary.extraCostAtLeast)} of ${ceiling}, ${estimate}`;
};

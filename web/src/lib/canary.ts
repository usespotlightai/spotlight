import type { CanaryGuardResponseDto, CanaryResponseDto } from '@/lib/api';

const GUARDS: Readonly<Record<string, string>> = {
  'sent-back-or-held': 'Sent back, held or failed',
  'check-failed': 'Failed checks',
  pattern: 'Showed the pattern',
};

const STATES: Readonly<Record<string, string>> = {
  running: 'Running',
  passed: 'Passed',
  failed: 'Failed',
  inconclusive: 'Ended without an answer',
  stopped: 'Stopped',
};

const ENDINGS: Readonly<Record<string, string>> = {
  'no-worse': 'The new config did no worse than live on every guard.',
  worse: 'The new config did worse than live by more than the margin.',
  costlier: 'The new config cost more over live than its ceiling allows.',
  'window-ended': 'The window ran out before the comparison was clear.',
  'stopped-by-person': 'A person stopped it.',
  'pull-request-merged': 'Its pull request merged.',
  'pull-request-closed': 'Its pull request closed.',
  'live-changed': 'The station’s live config changed.',
  'canary-off': 'The line’s canary was switched off.',
};

export const guardLabel = (guard: CanaryGuardResponseDto): string =>
  GUARDS[guard.guard] ?? guard.guard;

export const canaryStateLabel = (canary: CanaryResponseDto): string =>
  STATES[canary.state] ?? canary.state;

export const canaryEndingNote = (canary: CanaryResponseDto): string | null =>
  canary.ending === null ? null : (ENDINGS[canary.ending] ?? canary.ending);

const percent = (share: number): string => `${Math.round(share * 100)}%`;

export const rateOf = (count: { count: number; of: number }): string =>
  count.of === 0 ? '–' : `${percent(count.count / count.of)} of ${count.of}`;

// Within the margin once the upper bound is under it, worse once the lower bound is over it.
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

export const signedPoints = (difference: number): string => {
  const points = Math.round(difference * 1000) / 10;

  return `${points > 0 ? '+' : ''}${points} pts`;
};

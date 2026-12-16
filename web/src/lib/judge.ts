import { formatPercent } from '@/lib/percent';

export const JUDGE_NOTE =
  'The judge scores each replay against the change people accepted for its task.';

export const CLAIMS_LABEL = 'Claims';

export const formatPassThreshold = (passThreshold: number): string =>
  passThreshold >= 1
    ? 'The question and every claim are met'
    : `The question and at least ${formatPercent(passThreshold)} of claims are met`;

// The API says who judges in a sentence that starts so; any other sentence says why judging is held.
export const judgingHeld = (judgedBy: string): boolean =>
  !judgedBy.startsWith('Judged by ');

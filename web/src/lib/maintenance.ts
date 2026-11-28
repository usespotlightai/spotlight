import { matchPath } from 'react-router';

import type {
  CorrectionPatternDetailResponseDto,
  CorrectionPatternResponseDto,
  CorrectionRateChangeResponseDto,
  CorrectionResponseDto,
  LineMaintenanceResponseDto,
} from '@/lib/api';
import type { ApprovalStatus } from '@/lib/approval-status';
import { formatDate } from '@/lib/date-format';
import { linePath } from '@/lib/team';

export type LineMaintenance = LineMaintenanceResponseDto;

export type CorrectionPattern = CorrectionPatternResponseDto;

export type CorrectionPatternDetail = CorrectionPatternDetailResponseDto;

export type Correction = CorrectionResponseDto;

export type PatternDecision = 'file' | 'dismiss';

export const correctionPatternPath = (
  slug: string,
  teamId: string,
  lineId: string,
  patternId: string,
): string => `${linePath(slug, teamId, lineId)}/patterns/${patternId}`;

const PATTERN_LINK = '/lines/:lineId/patterns/:patternId';

export const patternIdOfLink = (link: string): string | null =>
  matchPath(PATTERN_LINK, `/${link.replace(/^\/+/, '')}`)?.params.patternId ??
  null;

const counted = (count: number, one: string, many: string): string =>
  `${count} ${count === 1 ? one : many}`;

export const seenOf = (pattern: CorrectionPattern): string =>
  `${counted(pattern.corrections, 'correction', 'corrections')} on ${counted(pattern.tasks, 'task', 'tasks')}`;

const STATES: Record<CorrectionPattern['state'], string> = {
  watching: 'Watching',
  surfaced: 'Waiting for the team',
  filed: 'Filed',
  fixing: 'Fixed, watching for new corrections',
  resolved: 'Resolved',
  dismissed: 'Dismissed',
};

export const stateOf = (pattern: CorrectionPattern): string =>
  STATES[pattern.state];

const STATUSES: Record<CorrectionPattern['state'], ApprovalStatus> = {
  watching: 'pending',
  surfaced: 'pending',
  filed: 'working',
  fixing: 'working',
  resolved: 'approved',
  dismissed: 'dismissed',
};

export const statusOf = (pattern: CorrectionPattern): ApprovalStatus =>
  STATUSES[pattern.state];

const CAUSES: Record<CorrectionPattern['type'], string> = {
  codebase: 'In the code',
  station: 'In the station config',
  process: 'In how the run worked',
};

export const causeOf = (pattern: CorrectionPattern): string =>
  CAUSES[pattern.type];

const FILE_LABELS: Record<CorrectionPattern['type'], string> = {
  codebase: 'File a task',
  station: 'Search the station',
  process: 'Propose a memory',
};

export const fileLabelOf = (pattern: CorrectionPattern): string =>
  FILE_LABELS[pattern.type];

export const waitsForTeam = (pattern: CorrectionPattern): boolean =>
  pattern.state === 'surfaced';

const SOURCES: Record<Correction['source'], string> = {
  message: 'Message',
  'sent-back': 'Sent back',
  held: 'Held as wrong',
  'review-comment': 'Review comment',
  push: 'Push',
  revert: 'Revert',
};

export const sourceOf = (correction: Correction): string =>
  SOURCES[correction.source];

const linesOf = (correction: Correction): string => {
  if (correction.lineStart === null) {
    return '';
  }

  return correction.lineEnd === null ||
    correction.lineEnd === correction.lineStart
    ? `:${correction.lineStart}`
    : `:${correction.lineStart}-${correction.lineEnd}`;
};

export const placeOf = (correction: Correction): string | null =>
  correction.path === null
    ? correction.repository
    : `${correction.path}${linesOf(correction)}`;

const CHECKS: Record<NonNullable<Correction['checked']>, string> = {
  caught: 'Caught by the new check',
  missed: 'Missed by the new check',
  'too-wide': 'The new check also fails after the fix',
  'not-checkable': 'Not checkable',
};

export const checkOf = (correction: Correction): string | null =>
  correction.checked === null ? null : CHECKS[correction.checked];

export const correctedOn = (at: string): string =>
  formatDate(new Date(at), { month: 'short', day: 'numeric' });

const rate = (value: number | null): string =>
  value === null ? 'No runs' : value.toFixed(2);

const VERDICTS: Record<CorrectionRateChangeResponseDto['verdict'], string> = {
  better: 'Fewer corrections',
  worse: 'More corrections',
  unchanged: 'No clear difference',
  insufficient: 'Too few runs to compare',
};

export const rateChangeOf = (
  change: CorrectionRateChangeResponseDto,
): { value: string; detail: string } => ({
  value: rate(change.after),
  detail: `${VERDICTS[change.verdict]}, ${rate(change.before)} before`,
});

export const slotsOf = (line: LineMaintenance): string =>
  `${line.open} of ${line.maxOpen} open`;

export const spendOf = (line: LineMaintenance): string =>
  `$${line.spend.spentUsd.toFixed(2)} of $${line.spend.capUsd.toFixed(2)}`;

export const unpricedOf = (line: LineMaintenance): string | undefined =>
  line.spend.unpriced === 0
    ? undefined
    : `${counted(line.spend.unpriced, 'session', 'sessions')} without a price in dollars, charged at a set rate`;

export const listedPatterns = (
  line: LineMaintenance,
): readonly CorrectionPattern[] =>
  line.patterns.filter((each) => each.state !== 'watching');

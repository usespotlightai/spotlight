import { matchPath } from 'react-router';

import type {
  CorrectionPatternDetailResponseDto,
  CorrectionPatternResponseDto,
  CorrectionRateChangeResponseDto,
  CorrectionResponseDto,
  LineMaintenanceResponseDto,
} from '@/lib/api';
import { formatDate } from '@/lib/date-format';
import type { NestedHeading } from '@/lib/nested-table';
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

export const fixOf = (pattern: CorrectionPattern): string | null => {
  if (pattern.fix === null) {
    return null;
  }

  const { verdict, after, before } = pattern.fix;

  return `${VERDICTS[verdict]}: ${rate(after)} per run, ${rate(before)} before`;
};

export const historyCheckOf = (pattern: CorrectionPattern): string | null =>
  pattern.historyCheck === null
    ? null
    : `${pattern.historyCheck.caught} caught, ${pattern.historyCheck.missed} missed, ${pattern.historyCheck.tooWide} too wide`;

export const closedOf = (line: LineMaintenance): string =>
  `${line.measures.closed} closed without a merge`;

export const spendOf = (line: LineMaintenance): string =>
  `$${line.spend.spentUsd.toFixed(2)}`;

export const capOf = (line: LineMaintenance): string =>
  `Cap: $${line.spend.capUsd.toFixed(2)} a month`;

export const NO_PATTERNS =
  'No mistake has been corrected 3 times on 2 tasks in 14 days.';

export const NEEDS_STATION = 'Line setting required: maintenance.station';

type FilingBlock = NonNullable<CorrectionPatternDetail['filingBlock']>;

const FILING_BLOCKS: Record<FilingBlock, string> = {
  'not-waiting': 'This pattern no longer waits for the team.',
  'search-asked':
    'A station search is already asked for. Filing opens again if the search does not start.',
  'no-station': NEEDS_STATION,
  'slots-full':
    'Each maintenance slot on this line is taken. Filing opens when a maintenance task finishes.',
};

export const filingBlockOf = (detail: CorrectionPatternDetail): string | null =>
  detail.filingBlock === null ? null : FILING_BLOCKS[detail.filingBlock];

export const PATTERNS_NOTE =
  'Mistakes that people corrected 3 times on 2 tasks in 14 days. Open a pattern to file a fix or dismiss it.';

export const PATTERN_HEADINGS: readonly NestedHeading[] = [
  { label: 'Pattern', indent: 'edge', size: 'minmax(16rem,3fr)' },
  { label: 'Seen', size: 'minmax(10rem,max-content)' },
  { label: 'Cause', size: 'minmax(9rem,max-content)' },
  { label: 'State', size: 'minmax(12rem,1fr)' },
];

export const unpricedOf = (line: LineMaintenance): string | undefined =>
  line.spend.unpriced === 0
    ? undefined
    : ` ${counted(line.spend.unpriced, 'session', 'sessions')} had no price in dollars. Spotlight charged a set rate for them.`;

export const listedPatterns = (
  line: LineMaintenance,
): readonly CorrectionPattern[] =>
  line.patterns.filter((each) => each.state !== 'watching');

import type {
  RunningReplayCheckResponseDto,
  RunningSearchResponseDto,
  StationRunningReplaysResponseDto,
} from '@/lib/api';
import { formatDate } from '@/lib/date-format';
import { spentIn } from '@/lib/inbox';
import type { LineMaintenance, Pattern } from '@/lib/maintenance';

export type StationRunningReplays = StationRunningReplaysResponseDto;

export type RunningSearch = RunningSearchResponseDto;

export type RunningCheck = RunningReplayCheckResponseDto;

export const OPEN_WORK_LABEL = 'Open at this station';

const OPEN_STATES: readonly Pattern['state'][] = [
  'surfaced',
  'filed',
  'fixing',
];

// Patterns about the station that wait for the team or whose fix is under way.
export const openPatternsAt = (
  line: LineMaintenance,
  stationId: string,
): readonly Pattern[] =>
  line.patterns.filter(
    (each) =>
      OPEN_STATES.includes(each.state) && each.stationIds.includes(stationId),
  );

const startedOf = (at: string): string =>
  formatDate(new Date(at), {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

const SEARCH_STEPS: Record<RunningSearch['state'], string> = {
  seeding: 'replaying the live config',
  searching: 'replaying candidates',
  'holding-out': 'checking the best candidate on held-out tasks',
  finished: 'finished',
  stopped: 'stopped',
};

export const searchTitleOf = (search: RunningSearch): string =>
  search.trigger === 'request' && search.requested.length > 0
    ? `Testing ${search.requested.join(', ')}`
    : 'Searching for a better config';

export const searchDetailOf = (search: RunningSearch): string =>
  `Started ${startedOf(search.startedAt)}, ${SEARCH_STEPS[search.state]}, ${spentIn(search.spent.amount, search.spent.currency)} of ${spentIn(search.ceiling.amount, search.ceiling.currency)} spent`;

export const checkTitleOf = (check: RunningCheck): string => {
  if (check.pullRequest !== null) {
    return `Replay check of pull request #${check.pullRequest}`;
  }

  return check.commit === null
    ? 'Replay check of a planned change'
    : `Replay check of commit ${check.commit.slice(0, 7)}`;
};

export const checkDetailOf = (check: RunningCheck): string =>
  `Started ${startedOf(check.startedAt)}, replaying`;

// Whether the station has anything open: unknown counts as open, so the page never calls it healthy before both have loaded.
export const anythingOpen = (
  maintenance: LineMaintenance | undefined,
  running: StationRunningReplays | undefined,
  stationId: string,
): boolean =>
  maintenance === undefined ||
  running === undefined ||
  openPatternsAt(maintenance, stationId).length > 0 ||
  running.search !== null ||
  running.checks.length > 0;

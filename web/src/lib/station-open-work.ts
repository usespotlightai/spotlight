import type {
  RunningReplayCheckResponseDto,
  StationRunningSearchResponseDto,
  StationRunningReplaysResponseDto,
} from '@/lib/api';
import { formatDate } from '@/lib/date-format';
import { spentIn } from '@/lib/inbox';
import type { LineMaintenance, Pattern } from '@/lib/maintenance';

export type StationRunningReplays = StationRunningReplaysResponseDto;

export type RunningSearch = StationRunningSearchResponseDto;

export type RunningCheck = RunningReplayCheckResponseDto;

export const OPEN_WORK_LABEL = 'Open at this station';

const OPEN_STATES: readonly Pattern['state'][] = [
  'surfaced',
  'filed',
  'fixing',
];

export const openPatternsAt = (
  line: LineMaintenance,
  stationId: string,
): readonly Pattern[] =>
  line.patterns.filter(
    (each) =>
      OPEN_STATES.includes(each.state) && each.stationIds.includes(stationId),
  );

export type OpenWork =
  | { readonly kind: 'search'; readonly search: RunningSearch }
  | { readonly kind: 'check'; readonly check: RunningCheck }
  | { readonly kind: 'pattern'; readonly pattern: Pattern };

const patternsIn = (
  patterns: readonly Pattern[],
  state: Pattern['state'],
): OpenWork[] =>
  patterns
    .filter((pattern) => pattern.state === state)
    .map((pattern) => ({ kind: 'pattern', pattern }));

export const openWorkAt = (
  maintenance: LineMaintenance | undefined,
  running: StationRunningReplays | undefined,
  stationId: string,
): readonly OpenWork[] => {
  const patterns = maintenance ? openPatternsAt(maintenance, stationId) : [];
  const search = running?.search ?? null;

  return [
    ...patternsIn(patterns, 'surfaced'),
    ...(search === null ? [] : [{ kind: 'search', search } as const]),
    ...(running?.checks ?? []).map(
      (check) => ({ kind: 'check', check }) as const,
    ),
    ...patternsIn(patterns, 'filed'),
    ...patternsIn(patterns, 'fixing'),
  ];
};

const SHOWN = 5;

const FEWEST_HIDDEN = 2;

export const capsOpenWork = (work: readonly OpenWork[]): boolean =>
  work.length >= SHOWN + FEWEST_HIDDEN;

export const shownOpenWork = (
  work: readonly OpenWork[],
  all: boolean,
): readonly OpenWork[] =>
  all || !capsOpenWork(work) ? work : work.slice(0, SHOWN);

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
  waiting: 'waiting for new failing runs to prove its candidate on',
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

export const notKnownHealthy = (
  maintenance: LineMaintenance | undefined,
  running: StationRunningReplays | undefined,
  stationId: string,
): boolean =>
  maintenance === undefined ||
  running === undefined ||
  openPatternsAt(maintenance, stationId).length > 0 ||
  running.search !== null ||
  running.checks.length > 0;

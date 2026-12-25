import type {
  GroupMeasuresResponseDto,
  InsightsPullRequestListResponseDto,
  InsightsPullRequestResponseDto,
  InsightsPullRequestsResponseDto,
  RepositorySpotlightShareResponseDto,
  RoundsShareResponseDto,
  TypeShareResponseDto,
  WeekShareResponseDto,
} from '@/lib/api';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { isOneOf } from '@/lib/one-of';

export type InsightsPullRequests = InsightsPullRequestsResponseDto;
export type InsightsPullRequestList = InsightsPullRequestListResponseDto;
export type InsightsPullRequest = InsightsPullRequestResponseDto;
export type WeekShare = WeekShareResponseDto;
export type RepositorySpotlightShare = RepositorySpotlightShareResponseDto;
export type GroupMeasures = GroupMeasuresResponseDto;
export type TypeShare = TypeShareResponseDto;
export type RoundsShare = RoundsShareResponseDto;

export type PullRequestAuthor = InsightsPullRequest['by'];
export type PullRequestType = InsightsPullRequest['type'];
export type PullRequestState = InsightsPullRequest['state'];
export type RoundBucket = RoundsShare['rounds'];

export const PULL_REQUEST_AUTHORS: readonly PullRequestAuthor[] = [
  'spotlight',
  'reviewed',
  'people',
  'bots',
];

export const PULL_REQUEST_TYPES: readonly PullRequestType[] = [
  'feature',
  'fix',
  'refactor',
  'tests',
  'chore',
  'other',
];

export const PULL_REQUEST_STATES: readonly PullRequestState[] = [
  'merged',
  'closed',
  'open',
];

export const ROUND_BUCKETS: readonly RoundBucket[] = ['0', '1', '2', '3+'];

const MAX_REPOSITORIES = 50;

const WEEK = /^\d{4}-\d{2}-\d{2}$/;

export const PULL_REQUEST_FILTER_KEYS = [
  'repository',
  'author',
  'type',
  'state',
  'week',
  'reverted',
  'rounds',
  'compared',
] as const;

export type PullRequestFilterKey = (typeof PULL_REQUEST_FILTER_KEYS)[number];

export type PullRequestFilter = {
  readonly [key in PullRequestFilterKey]?: string;
};

const valid = (key: PullRequestFilterKey, value: string): boolean => {
  switch (key) {
    case 'author':
      return isOneOf(PULL_REQUEST_AUTHORS, value);
    case 'type':
      return isOneOf(PULL_REQUEST_TYPES, value);
    case 'state':
      return isOneOf(PULL_REQUEST_STATES, value);
    case 'rounds':
      return isOneOf(ROUND_BUCKETS, value);
    case 'reverted':
    case 'compared':
      return value === 'true';
    case 'week':
      return WEEK.test(value);
    case 'repository':
      return value.split(',').filter(Boolean).length <= MAX_REPOSITORIES;
  }
};

export const pullRequestFilterOf = (
  params: URLSearchParams,
): PullRequestFilter =>
  Object.fromEntries(
    PULL_REQUEST_FILTER_KEYS.flatMap((key) => {
      const value = params.get(key);

      return nonEmpty(value) && valid(key, value)
        ? [[key, value] as const]
        : [];
    }),
  );

export const pullRequestsNarrowedBy = (
  filter: PullRequestFilter,
): PullRequestFilterKey[] =>
  PULL_REQUEST_FILTER_KEYS.filter((key) => Boolean(filter[key]));

const AUTHORS: Record<PullRequestAuthor, string> = {
  spotlight: t('insights.insightsPullRequests.author.spotlight'),
  reviewed: t('insights.insightsPullRequests.author.reviewed'),
  people: t('insights.insightsPullRequests.author.people'),
  bots: t('insights.insightsPullRequests.author.bots'),
};

const TYPES: Record<PullRequestType, string> = {
  feature: t('insights.insightsPullRequests.type.feature'),
  fix: t('insights.insightsPullRequests.type.fix'),
  refactor: t('insights.insightsPullRequests.type.refactor'),
  tests: t('insights.insightsPullRequests.type.tests'),
  chore: t('insights.insightsPullRequests.type.chore'),
  other: t('insights.insightsPullRequests.type.other'),
};

const STATES: Record<PullRequestState, string> = {
  merged: t('insights.insightsPullRequests.state.merged'),
  closed: t('insights.insightsPullRequests.state.closed'),
  open: t('insights.insightsPullRequests.state.open'),
};

const ROUNDS: Record<RoundBucket, string> = {
  '0': t('insights.insightsPullRequests.rounds.none'),
  '1': t('insights.insightsPullRequests.rounds.one'),
  '2': t('insights.insightsPullRequests.rounds.two'),
  '3+': t('insights.insightsPullRequests.rounds.threeOrMore'),
};

const FILTER_LABELS: Record<PullRequestFilterKey, string> = {
  repository: t('insights.insightsPullRequests.filter.repository'),
  author: t('insights.insightsPullRequests.filter.author'),
  type: t('insights.insightsPullRequests.filter.type'),
  state: t('insights.insightsPullRequests.filter.state'),
  week: t('insights.insightsPullRequests.filter.week'),
  reverted: t('insights.insightsPullRequests.filter.reverted'),
  rounds: t('insights.insightsPullRequests.filter.rounds'),
  compared: t('insights.insightsPullRequests.filter.compared'),
};

export const formatAuthor = (author: PullRequestAuthor): string =>
  AUTHORS[author];

export const formatType = (type: PullRequestType): string => TYPES[type];

// The type as a sentence names it.
const TYPE_NAMES: Record<PullRequestType, string> = {
  feature: t('insights.pullRequestTypeNames.feature'),
  fix: t('insights.pullRequestTypeNames.fix'),
  refactor: t('insights.pullRequestTypeNames.refactor'),
  tests: t('insights.pullRequestTypeNames.tests'),
  chore: t('insights.pullRequestTypeNames.chore'),
  other: t('insights.pullRequestTypeNames.other'),
};

export const pullRequestTypeName = (type: PullRequestType): string =>
  TYPE_NAMES[type];

export const formatState = (state: PullRequestState): string => STATES[state];

export const formatRounds = (rounds: RoundBucket): string => ROUNDS[rounds];

export const pullRequestFilterLabel = (key: PullRequestFilterKey): string =>
  FILTER_LABELS[key];

// The filter as a sentence names it.
const FILTER_NAMES: Record<PullRequestFilterKey, string> = {
  repository: t('insights.pullRequestFilterNames.repository'),
  author: t('insights.pullRequestFilterNames.author'),
  type: t('insights.pullRequestFilterNames.type'),
  state: t('insights.pullRequestFilterNames.state'),
  week: t('insights.pullRequestFilterNames.week'),
  reverted: t('insights.pullRequestFilterNames.reverted'),
  rounds: t('insights.pullRequestFilterNames.rounds'),
  compared: t('insights.pullRequestFilterNames.compared'),
};

export const pullRequestFilterName = (key: PullRequestFilterKey): string =>
  FILTER_NAMES[key];

export const formatPullRequestFilterValue = (
  key: PullRequestFilterKey,
  value: string,
): string => {
  switch (key) {
    case 'author':
      return isOneOf(PULL_REQUEST_AUTHORS, value) ? AUTHORS[value] : value;
    case 'type':
      return isOneOf(PULL_REQUEST_TYPES, value) ? TYPES[value] : value;
    case 'state':
      return isOneOf(PULL_REQUEST_STATES, value) ? STATES[value] : value;
    case 'rounds':
      return isOneOf(ROUND_BUCKETS, value) ? ROUNDS[value] : value;
    case 'reverted':
      return t('insights.insightsPullRequests.yes');
    case 'compared':
      return t('insights.insightsPullRequests.whereSpotlightMerged');
    case 'repository': {
      const named = value.split(',').filter(Boolean);
      return named.length === 1
        ? (named[0] ?? value)
        : t('insights.insightsPullRequests.repositoryCount', {
            count: named.length,
          });
    }
    case 'week':
    default:
      return value;
  }
};

const repositoriesFilter = (
  repositories: readonly string[],
): PullRequestFilter => {
  if (repositories.length === 0) {
    return {};
  }

  return repositories.length <= MAX_REPOSITORIES
    ? { repository: repositories.join(',') }
    : { compared: 'true' };
};

export const mergedPullRequestsFilter = (
  narrowed: PullRequestFilter = {},
): PullRequestFilter => ({ state: 'merged', ...narrowed });

export const weekFilter = (
  week: string,
  repository: string | null,
  author?: PullRequestAuthor,
): PullRequestFilter =>
  mergedPullRequestsFilter({
    week,
    ...(nonEmpty(repository) ? { repository } : {}),
    ...(author ? { author } : {}),
  });

export const groupFilter = (
  author: PullRequestAuthor,
  repositories: readonly string[],
  narrowed: PullRequestFilter = {},
): PullRequestFilter =>
  mergedPullRequestsFilter({
    author,
    ...(author === 'people' ? repositoriesFilter(repositories) : {}),
    ...narrowed,
  });

export const typeFilter = (
  type: PullRequestType,
  author: PullRequestAuthor,
): PullRequestFilter => mergedPullRequestsFilter({ type, author });

export const formatMean = (mean: number | null): string =>
  mean === null ? '–' : mean.toFixed(1);

export const formatSize = (pullRequest: InsightsPullRequest): string =>
  pullRequest.additions === null || pullRequest.deletions === null
    ? '–'
    : `+${pullRequest.additions.toLocaleString()} −${pullRequest.deletions.toLocaleString()}`;

export const PULL_REQUESTS_LIST_ID = 'pull-request-list';

const SPOTLIGHT_COMPARED_WITH_PEOPLE = t(
  'insights.insightsPullRequests.comparisonBasis',
);

const PULL_REQUEST_TYPE_SOURCE = t('insights.insightsPullRequests.typeSource');

export const TIME_TO_MERGE_NOTE = t(
  'insights.insightsPullRequests.timeToMergeDescription',
  { spotlightComparedWithPeople: SPOTLIGHT_COMPARED_WITH_PEOPLE },
);

export const MERGE_BY_TYPE_NOTE = t(
  'insights.insightsPullRequests.mergeByTypeDescription',
  {
    spotlightComparedWithPeople: SPOTLIGHT_COMPARED_WITH_PEOPLE,
    pullRequestTypeSource: PULL_REQUEST_TYPE_SOURCE,
  },
);

export const WEEK_BY_WEEK_NOTE = t(
  'insights.insightsPullRequests.weekByWeekDescription',
);

export const BY_REPOSITORY_NOTE = t(
  'insights.insightsPullRequests.byRepositoryDescription',
);

export const TYPES_NOTE = t('insights.insightsPullRequests.typesDescription', {
  spotlightComparedWithPeople: SPOTLIGHT_COMPARED_WITH_PEOPLE,
  pullRequestTypeSource: PULL_REQUEST_TYPE_SOURCE,
});

export const REVIEW_DEPTH_NOTE = t(
  'insights.insightsPullRequests.reviewDepthDescription',
  { spotlightComparedWithPeople: SPOTLIGHT_COMPARED_WITH_PEOPLE },
);

export const PULL_REQUEST_LIST_NOTE = t(
  'insights.insightsPullRequests.listDescription',
);

export const AGAINST_PEOPLE_NOTE = t(
  'insights.insightsPullRequests.againstPeopleDescription',
);

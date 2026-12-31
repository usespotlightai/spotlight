import type {
  LineResponseDto,
  MemoryDraftFailureResponseDto,
  MemoryResponseDto,
  ProposedMemoryResponseDto,
  RunMemoriesResponseDto,
  TeamMemorySetResponseDto,
} from '@/lib/api';
import { type ApprovalStatus, DISMISSED } from '@/lib/approval-status';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { teamSectionPath } from '@/lib/team';

export type Memory = MemoryResponseDto;

export type ProposedMemory = ProposedMemoryResponseDto;

export type MemoryDraftFailure = MemoryDraftFailureResponseDto;

export type RunMemoriesData = RunMemoriesResponseDto;

export type MemorySet = TeamMemorySetResponseDto;

export type MemorySource = NonNullable<MemorySet['source']>;

export const FOCUS_PARAM = 'memory';

export const memoryPath = (slug: string, teamId: string, key: string): string =>
  `${teamSectionPath(slug, teamId, 'memory')}?${FOCUS_PARAM}=${encodeURIComponent(key)}`;

export const suppliedMemories = (memories: RunMemoriesData): Memory[] => {
  const briefed = new Set(memories.briefed.map((memory) => memory.revisionId));

  return [
    ...memories.briefed,
    ...memories.recalled.filter((memory) => !briefed.has(memory.revisionId)),
  ];
};

export const hasNoMemories = (memories: RunMemoriesData): boolean =>
  suppliedMemories(memories).length === 0 && memories.proposed.length === 0;

/** The run that proposed a memory, or the task with the answer that it rests on. */
export type MemorySourcePage = {
  readonly path: string;
  readonly title: string;
};

export const fromAnAnswer = (memory: ProposedMemory): boolean =>
  memory.restsOn === 'answer';

// A server from before this does not say.
export const alikeOf = (
  memory: Partial<Pick<ProposedMemory, 'alike'>>,
): ProposedMemory['alike'] => memory.alike ?? [];

const SCOPE_LABELS: Record<ProposedMemory['scope'], string> = {
  team: t('memory.memory.scope.team'),
  line: t('memory.memory.scope.line'),
  station: t('memory.memory.scope.station'),
};

type Scoped = Pick<ProposedMemory, 'scope'>;

export const scopeOf = (memory: Scoped): string => SCOPE_LABELS[memory.scope];

export const undecided = (memory: ProposedMemory): boolean =>
  memory.state === 'proposed';

export const dismissable = (memory: ProposedMemory): boolean =>
  memory.state === 'proposed' ||
  memory.state === 'accepted' ||
  memory.state === 'opened';

export const copyable = (memory: ProposedMemory): boolean =>
  memory.state === 'accepted' && !memory.draft.writable;

// Why this person may not decide on proposed memories, or null when they may. A server from before this does not say; it answers the request.
export const decisionBlockOf = (
  mayDecide: boolean | undefined,
): string | null =>
  mayDecide === false ? t('inbox.proposedMemoryControls.mayNotDecide') : null;

export const writing = (memory: ProposedMemory): boolean =>
  memory.state === 'accepted' && memory.draft.writable;

export const proposedSummary = (
  memories: readonly ProposedMemory[],
  agent = t('memory.memory.unnamedAgent'),
): string => {
  const open = memories.filter(undecided).length;
  const proposed = t('memory.memory.proposedCount', {
    count: memories.length,
    agent,
  });

  return open > 0
    ? t('memory.memory.proposedToReview', { proposed, open })
    : t('memory.memory.proposedAllDecided', { proposed });
};

/** Accepted to be forgotten, but Spotlight let it go: the team changed the memory before it could. */
export const leftAsItIs = (memory: ProposedMemory): boolean =>
  memory.ending === 'changed_by_team';

export const leftAsItIsText = (memory: ProposedMemory): string => {
  const name = memory.acceptedBy?.name;

  return nonEmpty(name)
    ? t('memory.memory.changedAfterForget', { name })
    : t('memory.memory.teamChangedFirst');
};

/** As it is shown: one to forget a memory that the team removed first is forgotten, like one Spotlight's pull request did. */
export const shownStateOf = (memory: ProposedMemory): ProposedMemory['state'] =>
  memory.ending === 'removed_by_team' ? 'merged' : memory.state;

export const proposalTitleOf = (memory: ProposedMemory): string => {
  if (memory.forgets && leftAsItIs(memory)) {
    return t('memory.memory.keptKey', { key: memory.forgets.key });
  }

  if (shownStateOf(memory) === 'closed') {
    return DISMISSED;
  }

  if (shownStateOf(memory) === 'merged') {
    return memory.forgets
      ? t('memory.memory.forgotKey', { key: memory.forgets.key })
      : t('memory.memory.remembered');
  }

  if (memory.state === 'accepted' || memory.state === 'opened') {
    return memory.forgets
      ? t('memory.memory.forgettingKey', { key: memory.forgets.key })
      : t('memory.memory.remembering');
  }

  return memory.forgets
    ? t('memory.memory.forgetKey', { key: memory.forgets.key })
    : t('memory.memory.remember');
};

export const proposalStatusOf = (memory: ProposedMemory): ApprovalStatus => {
  if (shownStateOf(memory) === 'closed') {
    return 'dismissed';
  }

  return shownStateOf(memory) === 'merged' ? 'approved' : 'pending';
};

const PROPOSAL_STATES: Record<ProposedMemory['state'], string> = {
  proposed: t('memory.memory.proposalState.proposed'),
  accepted: t('memory.memory.proposalState.accepted'),
  opened: t('memory.memory.proposalState.opened'),
  merged: t('memory.memory.proposalState.merged'),
  closed: t('memory.memory.proposalState.closed'),
};

export const proposalStateOf = (proposal: ProposedMemory): string =>
  proposal.state === 'accepted' && proposal.forgets
    ? t('memory.memory.forgetting')
    : PROPOSAL_STATES[shownStateOf(proposal)];

export const draftFailureOf = (
  memory: ProposedMemory,
  failures: readonly MemoryDraftFailure[],
): MemoryDraftFailure | null => {
  const { folder } = memory.draft;

  return (
    (folder &&
      failures.find((each) => each.repository === folder.repository)) ??
    null
  );
};

export const draftFailureText = (failure: MemoryDraftFailure): string =>
  t('memory.memory.draftError', {
    repository: failure.repository,
    reason: failure.reason,
  });

export type MemoryFilter = {
  readonly line: string | null;
  readonly station: string | null;
  readonly repository: string | null;
  readonly search: string | null;
};

const FILTERED = ['line', 'station', 'repository', 'search'] as const;

export const filterOf = (params: URLSearchParams): MemoryFilter => ({
  line: params.get('line'),
  station: params.get('station'),
  repository: params.get('repository'),
  search: params.get('search'),
});

export const paramsOf = (filter: MemoryFilter): Record<string, string> =>
  Object.fromEntries(
    FILTERED.flatMap((key) => {
      const value = filter[key];
      return nonEmpty(value) ? [[key, value] as const] : [];
    }),
  );

export const narrowedBy = (filter: MemoryFilter): number =>
  FILTERED.filter((key) => nonEmpty(filter[key])).length;

export const narrowed = (filter: MemoryFilter): boolean =>
  narrowedBy(filter) > 0;

export const UNNARROWED: MemoryFilter = {
  line: null,
  station: null,
  repository: null,
  search: null,
};

export interface MemoryCount {
  readonly what: string;
  readonly count: number;
}

export const memoryCounts = (memories: RunMemoriesData): MemoryCount[] =>
  [
    {
      what: t('memory.memory.supplied'),
      count: suppliedMemories(memories).length,
    },
    { what: t('memory.memory.proposed'), count: memories.proposed.length },
  ].filter((each) => each.count > 0);

export const memoryListPath = (
  slug: string,
  teamId: string,
  filter: MemoryFilter,
): string => {
  const query = new URLSearchParams(paramsOf(filter)).toString();
  const base = teamSectionPath(slug, teamId, 'memory');

  return query ? `${base}?${query}` : base;
};

type PlaceKind = 'team' | 'line' | 'station' | 'repository' | 'path';

export type PlaceNode = {
  readonly kind: PlaceKind;
  readonly label: string;
  readonly joinedBy: string | null;
  readonly children: readonly PlaceNode[];
};

type Placed = Pick<Memory, 'key' | 'scope' | 'repository' | 'paths'>;

const scopeKeysOf = ({
  key,
  scope,
}: Placed): { line: string | null; station: string | null } => {
  const parts = key.split('/');

  return {
    line: scope === 'team' ? null : (parts.at(0) ?? null),
    station: scope === 'station' ? (parts.at(1) ?? null) : null,
  };
};

export const placeTreeOf = (
  memory: Placed,
  lines: readonly LineResponseDto[],
): PlaceNode => {
  const keys = scopeKeysOf(memory);
  const line = lines.find((each) => each.key === keys.line);
  const station = line?.stations.find((each) => each.key === keys.station);
  const paths: PlaceNode[] = memory.paths.map((path) => ({
    kind: 'path',
    label: path,
    joinedBy: ' › ',
    children: [],
  }));
  const repository: PlaceNode[] = nonEmpty(memory.repository)
    ? [
        {
          kind: 'repository',
          label: memory.repository,
          joinedBy: ' › ',
          children: paths,
        },
      ]
    : [];
  const stations: PlaceNode[] = nonEmpty(keys.station)
    ? [
        {
          kind: 'station',
          label: station?.name ?? keys.station,
          joinedBy: ' › ',
          children: repository,
        },
      ]
    : repository;

  if (nonEmpty(keys.line)) {
    return {
      kind: 'line',
      label: line?.name ?? keys.line,
      joinedBy: null,
      children: stations,
    };
  }

  return {
    kind: 'team',
    label: t('memory.memory.wholeTeam'),
    joinedBy: null,
    children: repository,
  };
};

export const workStationsOf = (
  line: LineResponseDto | undefined,
): LineResponseDto['stations'] =>
  (line?.stations ?? []).filter((each) => each.kind === 'work');

export const repositoriesOf = (
  line: LineResponseDto | undefined,
  lines: readonly LineResponseDto[],
): string[] => [
  ...new Set(
    (line ? [line] : lines).flatMap((each) =>
      each.repositories.map((repository) => repository.fullName),
    ),
  ),
];

export const acceptedMemory = <Review extends { memories: ProposedMemory[] }>(
  review: Review,
  id: string,
): Review => ({
  ...review,
  memories: review.memories.map((memory) =>
    memory.id === id ? { ...memory, state: 'accepted' } : memory,
  ),
});

// Who dismisses it is known only once the server answers.
const THE_VIEWER: NonNullable<ProposedMemory['closedBy']> = {
  id: 'viewer',
  name: null,
  image: null,
};

export const rejectedMemory = <Review extends { memories: ProposedMemory[] }>(
  review: Review,
  id: string,
): Review => ({
  ...review,
  memories: review.memories.map((memory) =>
    memory.id === id
      ? {
          ...memory,
          state: 'closed',
          closedBy: THE_VIEWER,
          ending: 'dismissed',
        }
      : memory,
  ),
});

export const memoryDecisionId = (memory: ProposedMemory): string =>
  `memory:${memory.id}`;

export const setForScope = (
  filter: Pick<MemoryFilter, 'line' | 'station'>,
  sets: readonly MemorySet[],
): MemorySet | null => {
  const line = nonEmpty(filter.line) ? filter.line : null;
  const station =
    line !== null && nonEmpty(filter.station) ? filter.station : null;

  return (
    sets.find((each) => each.line === line && each.station === station) ?? null
  );
};

export const writableSource = (set: MemorySet | null): MemorySource | null =>
  set?.writable === true ? set.source : null;

const GITHUB = 'https://github.com';

const pathOnGitHub = (...parts: readonly string[]): string =>
  parts
    .flatMap((part) => part.split('/'))
    .filter(Boolean)
    .map(encodeURIComponent)
    .join('/');

type FileAction = 'edit' | 'delete';

export const memoryFileUrl = (
  memory: Pick<Memory, 'file' | 'writable'>,
  action: FileAction,
): string | null =>
  memory.writable && memory.file !== null
    ? `${GITHUB}/${memory.file.repository}/${action}/HEAD/${pathOnGitHub(memory.file.path)}`
    : null;

export const newMemoryUrl = (source: MemorySource): string =>
  `${GITHUB}/${source.repository}/new/HEAD/${pathOnGitHub(source.path)}`;

export type MemoryDetailHeading = {
  readonly label: string;
  readonly numeric?: boolean;
};

export const TEAM_MEMORY_DETAILS: readonly MemoryDetailHeading[] = [
  { label: t('memory.memory.appliesTo') },
  { label: t('memory.memory.since') },
  { label: t('memory.memory.runs'), numeric: true },
];

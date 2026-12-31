import type {
  MemoryResponseDto,
  ProposedMemoryResponseDto,
  RunMemoriesResponseDto,
} from '@/lib/api';
import { nonEmpty } from '@/lib/non-empty';
import { taskOfRun, teamOfTask, world } from '@/mocks/world';
import type { HistoryRun } from '@/mocks/world/insights-history';
import { historyRunOf, lineOfStation } from '@/mocks/world/past-work';
import { MAYA } from '@/mocks/world/people';
import { PLATFORM_ID } from '@/mocks/world/platform';
import {
  MEMORY_SEED,
  placeOfMemory,
  seededMemory,
} from '@/mocks/world/team-memories';
import {
  GONE_REMEMBER,
  GONE_THOUGHT,
  provenanceStep,
} from '@/mocks/world/work-stories';

const DRAIN = seededMemory(PLATFORM_ID, 'drain-webhook-retries-first');
const GONE = seededMemory(
  PLATFORM_ID,
  'delivery/implementation/gone-is-permanent',
);
const STAGING = seededMemory(PLATFORM_ID, 'delivery/restart-staging-worker');
const SMALL_PRS = seededMemory(PLATFORM_ID, 'delivery/small-pull-requests');

const HANDBOOK_PULL = 'https://github.com/acme/handbook/pull/';

const proposal = (
  over: Partial<ProposedMemoryResponseDto> & {
    id: string;
    key: string;
    body: string;
  },
): ProposedMemoryResponseDto => {
  const { key, ...rest } = over;

  return {
    state: 'proposed',
    scope: 'team',
    repository: null,
    paths: [],
    forgets: null,
    draft: {
      key,
      folder: null,
      file: null,
      text: `${over.body}\n`,
      hcl: '',
      writable: true,
    },
    pullRequest: null,
    acceptedBy: null,
    closedBy: null,
    settledAt: null,
    ending: null,
    harness: 'claude-code',
    steps: [],
    notes: [],
    restsOn: 'run',
    replaces: null,
    alike: [],
    ...rest,
  };
};

const NOTHING: RunMemoriesResponseDto = {
  briefed: [],
  omitted: [],
  recalled: [],
  proposed: [],
  reviewItemId: null,
};

const RUN_MEMORIES: Record<string, Partial<RunMemoriesResponseDto>> = {
  run_checkout_1: { recalled: [SMALL_PRS] },
  run_retries_2: {
    briefed: [STAGING],
    proposed: [
      proposal({
        id: 'proposal_gone',
        key: GONE.key,
        body: GONE.body,
        scope: GONE.scope,
        repository: GONE.repository,
        paths: GONE.paths,
        state: 'merged',
        ending: 'merged',
        pullRequest: {
          url: `${HANDBOOK_PULL}41`,
          state: 'merged',
          held: false,
        },
        settledAt: GONE.stoodFrom,
        steps: [
          provenanceStep('run_retries_2', GONE_THOUGHT),
          provenanceStep('run_retries_2', GONE_REMEMBER, 'remember'),
        ],
      }),
    ],
  },
  run_retries_3: { briefed: [GONE, STAGING], recalled: [DRAIN] },
  run_billing_1: {
    proposed: [
      proposal({
        id: 'proposal_billing_database',
        key: 'delivery/billing-database-unreachable',
        body: 'Runners cannot reach the billing database at 10.0.4.12, so the invoice reconcile script cannot run from Spotlight.',
        steps: [
          provenanceStep(
            'run_billing_1',
            'The reconcile script cannot reach the billing database from the runner.',
          ),
        ],
        scope: 'line',
        state: 'closed',
        pullRequest: {
          url: `${HANDBOOK_PULL}43`,
          state: 'closed',
          held: false,
        },
        ending: 'dismissed',
        closedBy: { id: MAYA.id, name: MAYA.name, image: MAYA.image },
      }),
    ],
  },
};

const MAX_BRIEFED = 4;

const standingAt = (memory: MemoryResponseDto, at: string): boolean =>
  memory.stoodFrom <= at &&
  (memory.stoodUntil === null || memory.stoodUntil > at);

type RunContext = Pick<
  HistoryRun,
  'teamId' | 'lineId' | 'stationId' | 'repositories'
> & { readonly startedAt: string };

const matches = (memory: MemoryResponseDto, run: RunContext): boolean => {
  const place = placeOfMemory(run.teamId, memory);

  return (
    (memory.scope === 'team' || place.lineId === run.lineId) &&
    (memory.scope !== 'station' || place.stationId === run.stationId) &&
    (memory.repository === null ||
      run.repositories.length === 0 ||
      run.repositories.includes(memory.repository))
  );
};

const contextOfRun = (runId: string): RunContext | undefined => {
  const past = historyRunOf(runId);
  if (past !== undefined && past.startedAt !== null && past.startedAt !== '') {
    return { ...past, startedAt: past.startedAt };
  }
  const taskId = taskOfRun(runId);
  const knownTask = nonEmpty(taskId);
  const teamId = knownTask ? teamOfTask(taskId) : undefined;
  const run = knownTask
    ? world().runs[taskId]?.find((each) => each.id === runId)
    : undefined;
  const stationId = run?.station?.id ?? '';
  const lineId = lineOfStation(stationId)?.id;

  return nonEmpty(teamId) && run && nonEmpty(lineId)
    ? { teamId, lineId, stationId, repositories: [], startedAt: run.startedAt }
    : undefined;
};

const briefedFor = (runId: string): MemoryResponseDto[] => {
  const run = contextOfRun(runId);

  return run
    ? (MEMORY_SEED[run.teamId]?.() ?? [])
        .filter(
          (memory) => standingAt(memory, run.startedAt) && matches(memory, run),
        )
        .slice(0, MAX_BRIEFED)
    : [];
};

export const runMemoriesOf = (runId: string): RunMemoriesResponseDto => ({
  ...NOTHING,
  briefed: briefedFor(runId),
  ...RUN_MEMORIES[runId],
});

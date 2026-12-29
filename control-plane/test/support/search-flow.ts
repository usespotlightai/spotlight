import { randomUUID } from 'node:crypto';

import { RepositoryUnreachableError } from '@github/application/errors/repository-unreachable.error';
import {
  PULL_REQUESTS,
  type PullRequestAt,
  type PullRequestOpening,
  type PullRequestPort,
  type PullRequestStatusDto,
} from '@github/application/ports/pull-request.port';
import {
  REPOSITORY_CONTENTS,
  type RepositoryCommit,
  type RepositoryContentsPort,
} from '@github/application/ports/repository-contents.port';
import { WORKSPACE_CONNECTIONS } from '@github/application/ports/workspace-connections.port';
import type { LineDefinitionStation } from '@lines/application/contracts/line-definition.contract';
import type { INestApplication } from '@nestjs/common';
import type { TestingModuleBuilder } from '@nestjs/testing';
import type { Env } from '@platform/config/env.schema';
import { EventSubscribers } from '@platform/events/event-subscribers';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import {
  CHANGE_JUDGE_SESSIONS,
  type ChangeJudgeSessionsPort,
} from '@replays/application/ports/change-judge-sessions.port';
import { SIDE_BY_SIDE_JUDGE_SESSIONS } from '@replays/application/ports/side-by-side-judge-sessions.port';
import { AdvanceSearches } from '@replays/application/services/advance-searches.service';
import { DispatchReplayRuns } from '@replays/application/services/dispatch-replay-runs.service';
import { RefreshReplaySets } from '@replays/application/services/refresh-replay-sets.service';
import { StartOracleReplay } from '@replays/application/services/start-oracle-replay.service';
import { WorkChangeJudgings } from '@replays/application/services/work-change-judgings.service';
import { MIN_PAIRED_TASKS } from '@replays/domain/services/gain-estimate';
import { heldOutShareOf } from '@replays/domain/value-objects/held-out-split.vo';
import { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { changeRoundOf } from '@replays/infrastructure/judging/assist-rounds';
import { DrizzleReplayRepository } from '@replays/infrastructure/persistence/drizzle/repositories/replay.repository';
import { DrizzleSearchRepository } from '@replays/infrastructure/persistence/drizzle/repositories/search.repository';
import {
  WORKING_COPY_ARCHIVE_STORE,
  type WorkingCopyArchiveStorePort,
} from '@runs/application/ports/working-copy-archive-store.port';
import { anOutboxRecord } from '@shared-kernel/application/ports/domain-event-subscriber.fake-spec';
import {
  TRANSACTION,
  type TransactionPort,
} from '@shared-kernel/application/ports/transaction.port';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { firstOf, lastOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import {
  ATTACHMENT_STORE,
  type AttachmentStorePort,
} from '@work/application/ports/attachment-store.port';
import { BriefedTask } from '@work/domain/value-objects/briefed-task.vo';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { and, eq, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import type { Agent, Test } from 'supertest';
import { afterAll, beforeAll, expect } from 'vitest';

import { acceptedByAPerson, journaledChange } from './accepted-runs';
import { openApp, served, TEST_USER_HEADER } from './app';
import {
  type SearchedStation,
  type SearchPolicyTerms,
  searchRunsSettled,
  searchStarted,
} from './auto-searches';
import { bodyOf } from './body';
import { insertRuns } from './ended-runs';
import { eventually, patienceOf } from './eventually';
import { posted, said, spent, toolChanged } from './harness-events';
import { scoredVerdict, tiedPairJudge } from './judges';
import { keptSet } from './kept-sets';
import { writtenStation } from './replays';
import { aDispatch, requestedByTask } from './runs';
import * as schema from './schema';
import { searchReadOf } from './search-read';
import { insertStations } from './stations';
import { createTeam } from './team';

const HOST = `host-search-flow-${randomUUID().slice(0, 8)}`;
const IMAGE = 'ghcr.io/acme/runner:main';
const POOL_TOKEN = `${'f'.repeat(8)}${randomUUID().replaceAll('-', '')}`;

// The line's runs and trials check out a repository, which needs a workspace connected to GitHub.
const connectedToGitHub = { isConnected: async () => true };

export const DELIVERY = randomUUID();
export const BUILD = randomUUID();
export const POLISH = randomUUID();
const SHIP = randomUUID();
const COMMIT = '4f7c2a9e1b3d5f8a0c6e2b4d7f9a1c3e5b8d0f2a';
const CLAIMS = [
  'It drains the queue in order.',
  'It keeps the oldest job first.',
  'It survives a restart.',
  'It tests the order.',
];
const SCORED = /score\((\d)\)/;
export const WITHIN = 60_000;
export const STUB_GUIDANCE = 'Keep the oldest job first after a restart.';
// What a replay run says when a plan has it make the mistake a pattern claim is about.
const MISTAKE = 'Left the RUNBOOK as it was.';

const attachmentStore = partial<AttachmentStorePort>({
  received: async () => [],
  stored: async () => true,
  taken: async () => undefined,
  open: async () => ({ bytes: new Uint8Array([1]), contentType: 'image/png' }),
});

const archiveStore: WorkingCopyArchiveStorePort = {
  grantUpload: async (archive) => ({
    url: `https://archives.test/${archive.id.value}`,
    headers: {},
  }),
  stored: async (archive) =>
    archive.location.kind === 'spotlight' ? archive.location : null,
  grantDownload: async (archive) =>
    `https://archives.test/${archive.id.value}?download`,
  remove: async () => {},
};

const judge: ChangeJudgeSessionsPort = {
  withdraw: async () => true,
  roundOf: changeRoundOf,
  judge: async (request) => {
    // A search's pattern claim, asked alone: failed where the run made the mistake.
    if (
      request.claims.length === 1 &&
      !CLAIMS.includes(request.claims[0] ?? '')
    ) {
      const mistaken = request.steps.find((each) =>
        each.text.includes(MISTAKE),
      );

      return {
        status: 'judged' as const,
        model: 'stub/judge',
        guidance: null,
        verdict: {
          reference: {
            met: true,
            reasons: [
              {
                text: 'It does the work.',
                steps: [firstOf(request.steps)?.index ?? 0],
                hunks: [],
              },
            ],
          },
          claims: [
            {
              index: 0,
              applies: true,
              met: mistaken === undefined,
              reasons: [
                {
                  text: mistaken
                    ? 'It left the RUNBOOK stale.'
                    : 'It updated the RUNBOOK.',
                  steps: [
                    mistaken?.index ?? firstOf(request.steps)?.index ?? 0,
                  ],
                  hunks: [],
                },
              ],
            },
          ],
        },
      };
    }

    const scoredStep = request.steps.find((each) => SCORED.test(each.text));
    const value = Number(SCORED.exec(scoredStep?.text ?? '')?.[1] ?? 1);

    return {
      status: 'judged' as const,
      model: 'stub/judge',
      guidance: value <= 2 ? STUB_GUIDANCE : null,
      verdict: scoredVerdict(
        value,
        CLAIMS,
        `It drains the queue as a ${value}.`,
        {
          steps: scoredStep ? [scoredStep.index] : [],
          hunks: [],
        },
      ),
    };
  },
};

export const CONFIG = 'acme/platform';
export const CONFIG_FILE = 'teams/core/delivery.tf';
export const PROMPT_FILE = 'teams/core/prompts/build.md';

export const CONFIG_LINE = `resource "spotlight_line" "core_delivery" {
  key  = "delivery"
  name = "Delivery"

  station {
    key       = "build"
    name      = "Build"
    kind      = "work"
    harness   = "claude-code"
    prompt    = file("\${path.module}/prompts/build.md")
    passes_to = ["ship"]
    diffs     = false
    decisions = false
    memories  = false

    judge {
      claims = ${JSON.stringify(CLAIMS)}
    }
  }

  station {
    key       = "polish"
    name      = "Polish"
    kind      = "work"
    harness   = "claude-code"
    prompt    = "Polish it."
    passes_to = ["ship"]
    diffs     = false
    decisions = false
    memories  = false

    judge {
      claims = ${JSON.stringify(CLAIMS)}
    }
  }
}
`;

export const github = {
  files: new Map<string, string>(),
  commits: [] as RepositoryCommit[],
  heads: new Map<string, string>(),
  opened: [] as PullRequestOpening[],
  closed: [] as PullRequestAt[],
  merged: [] as (PullRequestAt & { readonly head: string })[],
  comments: [] as { number: number; body: string }[],
  statuses: new Map<
    number,
    Pick<PullRequestStatusDto, 'state' | 'closedAt'> &
      Partial<Pick<PullRequestStatusDto, 'head'>>
  >(),
  failing: null as Error | null,
  commentFailing: null as Error | null,
  before: { keep: null, open: null, answer: null } as Record<
    'keep' | 'open' | 'answer',
    (() => Promise<void>) | null
  >,
};

// Each commit has a name of its own, also one whose branch never moves.
let written = 1;

// Nothing is on it but the config of the line.
export const gitHubEmptied = (): void => {
  github.files.clear();
  github.files.set(CONFIG_FILE, CONFIG_LINE);
  github.files.set(PROMPT_FILE, 'Build it.');
  github.commits.length = 0;
  github.heads.clear();
  github.before = { keep: null, open: null, answer: null };
  written = 1;
  github.opened.length = 0;
  github.closed.length = 0;
  github.merged.length = 0;
  github.comments.length = 0;
  github.statuses.clear();
  github.failing = null;
  github.commentFailing = null;
};

export const GITHUB_ID_BASE = 1_000;

// What a test has happen once, right before Spotlight keeps which commit it writes, before its pull request opens, or before the answer to that comes.
const comesBetween = async (
  point: 'keep' | 'open' | 'answer',
): Promise<void> => {
  const happens = github.before[point];

  github.before[point] = null;
  await happens?.();
};

const isOpenOnHost = (number: number): boolean =>
  (github.statuses.get(number)?.state ?? 'open') === 'open';

const newestOf = (branch: string): number =>
  github.opened.map((each) => each.branch).lastIndexOf(branch) + 1;

const repositoryContents: RepositoryContentsPort = {
  fileAt: async (_workspace, repository, path) => {
    if (repository.value !== CONFIG) {
      throw new RepositoryUnreachableError(repository.value);
    }

    const content = github.files.get(path);

    return content === undefined
      ? null
      : {
          content,
          blobSha: 'blob_1',
          commit: 'commit_1',
          defaultBranch: 'main',
        };
  },
  headOf: async (_workspace, repository) => {
    if (repository.value !== CONFIG) {
      throw new RepositoryUnreachableError(repository.value);
    }

    return { commit: 'commit_1', defaultBranch: 'main' };
  },
  tipOf: async () => 'commit_1',
  pathsAt: async () =>
    [...github.files.keys()].map((path) => ({ path, isLink: false })),
  filesUnder: async (_workspace, _repository, directory) =>
    [...github.files.entries()]
      .filter(([path]) => !directory || path.startsWith(`${directory}/`))
      .map(([path, content]) => ({ path, content })),
  filesIn: async () => [],
  headOfBranch: async (_workspace, _repository, branch, mark) => {
    const head = lastOf(
      github.commits.filter((each) => each.branch === branch),
    );
    const commit = github.heads.get(branch);

    return head && nonEmpty(commit)
      ? {
          commit,
          isMarked:
            head.mark?.line === mark.line && head.mark.sealed === mark.sealed,
        }
      : null;
  },
  committed: async (_workspace, _repository, commit, keep) => {
    written += 1;

    const commitSha = `commit_${written}`;

    await comesBetween('keep');
    await keep?.(commitSha);
    github.commits.push(commit);
    github.heads.set(commit.branch, commitSha);
    await comesBetween('open');
    return commitSha;
  },
};

type PullRequestFound = NonNullable<
  Awaited<ReturnType<PullRequestPort['newestFromBranch']>>
>;

const pullRequests: PullRequestPort = {
  open: async (opening) => {
    const newest = newestOf(opening.branch);
    const isKnown = newest > 0 && isOpenOnHost(newest);

    if (!isKnown) {
      github.opened.push(opening);
    }

    const number = isKnown ? newest : github.opened.length;

    await comesBetween('answer');

    return {
      url: `https://github.com/${CONFIG}/pull/${number}`,
      number,
      id: GITHUB_ID_BASE + number,
      repository: CONFIG,
    };
  },
  edit: async () => {},
  statusOf: async (at) => {
    if (github.failing) {
      throw github.failing;
    }

    return {
      gitHubId: null,
      mergeCommit: null,
      head: null,
      ...(github.statuses.get(at.number) ?? { state: 'open', closedAt: null }),
    };
  },
  snapshotOf: async () => null,
  newestFromBranch: async (_workspace, repository, branch) => {
    const number = newestOf(branch);

    return number === 0
      ? null
      : partial<PullRequestFound>({
          url: PullRequestUrl.of(`https://github.com/${CONFIG}/pull/${number}`),
          repository,
          number,
          gitHubId: GITHUB_ID_BASE + number,
          ...(github.statuses.get(number) ?? { state: 'open', closedAt: null }),
        });
  },
  mergeabilityOf: async () => ({
    state: 'open',
    mergeable: true,
    branch: null,
    base: null,
    head: null,
  }),
  retarget: async () => {},
  close: async (at) => {
    if (github.failing) {
      throw github.failing;
    }

    const closedAt = new Date();

    github.closed.push(at);
    github.statuses.set(at.number, { state: 'closed', closedAt });

    return closedAt;
  },
  merge: async (at, head) => {
    if (github.failing) {
      throw github.failing;
    }

    github.merged.push({ ...at, head });
    github.statuses.set(at.number, { state: 'merged', closedAt: new Date() });
  },
  comment: async (at, body) => {
    if (github.commentFailing) {
      throw github.commentFailing;
    }

    github.comments.push({ number: at.number, body });
  },
  changedOn: async () => ({ paths: [], complete: true }),
  changedIn: async () => ({ paths: [], complete: true }),
  ofCommit: async () => [],
};

// oxlint-disable-next-line import/no-mutable-exports -- openSearchFlow sets it in beforeAll; specs read the live binding
export let app: INestApplication;
// oxlint-disable-next-line import/no-mutable-exports -- openSearchFlow sets it in beforeAll; specs read the live binding
export let db: DrizzleDatabase;
// oxlint-disable-next-line import/no-mutable-exports -- openSearchFlow sets it in beforeAll; specs read the live binding
export let team: Awaited<ReturnType<typeof createTeam>>;

export const http = (): Agent => served(app);

export interface Caller {
  readonly get: (path: string) => Test;
  readonly post: (path: string, body?: object) => Test;
}

export interface Owner extends Caller {
  readonly put: (path: string, body: object, version: number) => Test;
  readonly delete: (path: string) => Test;
}

export const owner = (): Owner => ({
  get: (path: string) =>
    http().get(path).set(TEST_USER_HEADER, team.owner.value),
  post: (path: string, body?: object) =>
    http()
      .post(path)
      .set(TEST_USER_HEADER, team.owner.value)
      .send(body ?? {}),
  put: (path: string, body: object, version: number) =>
    http()
      .put(path)
      .set(TEST_USER_HEADER, team.owner.value)
      .set('If-Match', `"${version}"`)
      .send(body),
  delete: (path: string) =>
    http().delete(path).set(TEST_USER_HEADER, team.owner.value),
});

export const bearing = (token: string): Caller => ({
  get: (path: string) =>
    http().get(path).set('Authorization', `Bearer ${token}`),
  post: (path: string, body?: object) =>
    http()
      .post(path)
      .set('Authorization', `Bearer ${token}`)
      .send(body ?? {}),
});

export const teamPath = (): string => `/api/teams/${team.teamId.value}`;
export const stationPath = (stationId = BUILD): string =>
  `${teamPath()}/lines/${DELIVERY}/stations/${stationId}`;

export interface Original {
  readonly taskId: string;
  readonly runId: string;
}

export const anOriginal = async (stationId = BUILD): Promise<Original> => {
  const taskId = randomUUID();
  const runId = randomUUID();
  const archiveId = randomUUID();
  const at = new Date();

  await db.insert(schema.task).values({
    id: taskId,
    branch: `feat/test-${taskId}`,
    openedFrom: 'person',
    workspaceId: team.workspaceId.value,
    stationId: BUILD,
    title: `Drain queue ${runId.slice(0, 4)}`,
    description: 'It stalls on restart.',
    originStationId: BUILD,
    createdById: team.owner.value,
    assigneeId: team.owner.value,
    finishedAt: at,
    workingCopyReleasedAt: at,
  });
  await insertRuns(db, {
    id: runId,
    workspaceId: team.workspaceId.value,
    ...requestedByTask(taskId, { teamId: team.teamId.value }),
    harness: 'claude-code',
    state: 'completed',
    exitCode: 0,
    endedAt: at,
    spec: {
      checkouts: [
        {
          remote: 'spotlight:repository',
          path: 'api',
          branch: `feat/test-${taskId}`,
        },
      ],
      command: { executable: 'claude-agent-acp', args: [] },
      briefing: 'Drain the queue.',
      handover: { options: ['ship'], noteLimit: 0 },
      resume: {},
      startingPoint: true,
    },
    startedFromArchiveId: archiveId,
    startedFromCheckouts: [{ path: 'api', commit: COMMIT }],
    startedFromAttempt: 1,
    startedFromAt: at,
  });
  await db.insert(schema.dispatch).values(
    aDispatch({
      runId,
      workspaceId: team.workspaceId.value,
      taskId,
      stationId,
      briefedTask: BriefedTask.of({
        stationId: StationId.of(stationId),
        title: 'Drain the queue',
        description: 'It stalls on restart.',
        reviewing: null,
        attachments: [],
        notes: [],
        openReviewComments: [],
      }).parts,
      endedAt: at,
    }),
  );
  await db.insert(schema.workingCopyArchive).values({
    id: archiveId,
    workspaceId: team.workspaceId.value,
    workingCopyKey: `work/task-${taskId}`,
    grantedToRunId: runId,
    size: 1_024,
    sha256: 'a'.repeat(64),
    grantedAt: at,
    completedAt: at,
  });
  await journaledChange(db, runId);
  await acceptedByAPerson(
    app,
    {
      workspaceId: team.workspaceId,
      teamId: team.teamId,
      lineId: DELIVERY,
      stationId,
      taskId,
      runId,
    },
    at,
  );

  return { taskId, runId };
};

export const createSet = async (
  originals: readonly Original[],
  stationId = BUILD,
): Promise<string> =>
  keptSet(
    app,
    { workspaceId: team.workspaceId.value, stationId },
    originals.map((each) => each.runId),
  );

export const refreshedBefore = (setId: string): Promise<boolean> =>
  app.get(RefreshReplaySets).refreshBefore(ReplaySetId.of(setId));

export const setRunsOf = async (setId: string): Promise<string[]> =>
  (
    await db
      .select({ runId: schema.replaySetEntry.runId })
      .from(schema.replaySetEntry)
      .where(eq(schema.replaySetEntry.setId, setId))
  ).map((each) => each.runId);

export const searchedAt = (stationId = BUILD): SearchedStation => ({
  app,
  db,
  lineId: DELIVERY,
  stationId,
});

export const startSearch = (
  terms: SearchPolicyTerms,
  stationId = BUILD,
): Promise<{ id: string; seedReplayId: string }> =>
  searchStarted(searchedAt(stationId), terms);

export type SearchRead = Awaited<ReturnType<typeof searchReadOf>>;

export type InboxEntry =
  | { kind: 'task'; id: string }
  | {
      kind: 'notice';
      id: string;
      teamId: string;
      form: string;
      headline: string;
      points: string[];
      link: string;
      linkLabel: string;
      externalLink: { url: string; label: string } | null;
      askedAt: string;
      unread: boolean;
      resolved: boolean;
    };

// What the team hears about its searches. The offer to name an agent comes to each team, at any time.
export const teamNotices = async (): Promise<
  Extract<InboxEntry, { kind: 'notice' }>[]
> =>
  bodyOf<{ readonly items: InboxEntry[] }>(
    await owner().get(`/api/workspaces/${team.slug}/inbox`).expect(200),
  ).items.filter(
    (each): each is Extract<InboxEntry, { kind: 'notice' }> =>
      each.kind === 'notice' && each.form !== 'name-agent',
  );

export const ADVISE_ON_STALL =
  'replays.advise-on-search-stalled-outside-config';

export const noticesSince = async (
  at: Date,
): Promise<Extract<InboxEntry, { kind: 'notice' }>[]> =>
  (await teamNotices()).filter(
    (each) => Date.parse(each.askedAt) >= at.getTime(),
  );

// How often it handled an event; null while one still waits for it.
export const handledBy = async (subscriber: string): Promise<number | null> => {
  const rows = await db
    .select()
    .from(schema.eventDelivery)
    .where(eq(schema.eventDelivery.subscriber, subscriber));

  return rows.every((each) => each.deliveredAt !== null) ? rows.length : null;
};

export const subscriberDone = async (subscriber: string): Promise<boolean> => {
  const rows = await db
    .select()
    .from(schema.eventDelivery)
    .where(eq(schema.eventDelivery.subscriber, subscriber));

  return rows.length > 0 && rows.every((each) => each.deliveredAt !== null);
};

export const deliveredTo = async (
  subscriber: string,
  about: 'runId' | 'replayId',
  id: string,
): Promise<boolean> => {
  const rows = await db
    .select({ deliveredAt: schema.eventDelivery.deliveredAt })
    .from(schema.eventDelivery)
    .innerJoin(
      schema.eventOutbox,
      eq(schema.eventOutbox.id, schema.eventDelivery.eventId),
    )
    .where(
      and(
        eq(schema.eventDelivery.subscriber, subscriber),
        sql`${schema.eventOutbox.payload} -> ${about} ->> 'value' = ${id}`,
      ),
    );

  return rows.length > 0 && rows.every((each) => each.deliveredAt !== null);
};

export const searchOf = (id: string): Promise<SearchRead> =>
  searchReadOf(app, id);

export const replaysSettled = async (searchId: string): Promise<boolean> =>
  (
    await app.get(DrizzleReplayRepository).ofSearch(SearchId.of(searchId))
  ).every((each) => !each.isInProgress);

export const turnedOff = async (id: string): Promise<void> => {
  await app.get<TransactionPort>(TRANSACTION).inTransaction(async () => {
    const searches = app.get(DrizzleSearchRepository);
    const search = await searches.locked(SearchId.of(id));

    if (search) {
      await searches.save(search.turnOff(new Date()));
    }
  });
  await eventually(() => searchRunsSettled(db, id), WITHIN);
};

export const searchRow = async (
  id: string,
): Promise<typeof schema.replaySearch.$inferSelect | undefined> =>
  firstOf(
    await db
      .select()
      .from(schema.replaySearch)
      .where(eq(schema.replaySearch.id, id)),
  );

export const searchState = async (
  id: string,
): Promise<(typeof schema.replaySearch.$inferSelect)['state'] | undefined> =>
  (await searchRow(id))?.state;

export const replayRow = async (
  id: string,
): Promise<typeof schema.replay.$inferSelect | undefined> =>
  firstOf(
    await db.select().from(schema.replay).where(eq(schema.replay.id, id)),
  );

export const originalsOf = async (replayId: string): Promise<string[]> =>
  (
    await db
      .select({ original: schema.replayEntry.originalRunId })
      .from(schema.replayEntry)
      .where(eq(schema.replayEntry.replayId, replayId))
  )
    .map((each) => each.original)
    .sort();

export const searchRunsOf = async (
  searchId: string,
): Promise<(typeof schema.run.$inferSelect)[]> =>
  db
    .select()
    .from(schema.run)
    .where(
      and(
        eq(schema.run.requesterOwner, 'replays'),
        eq(schema.run.requesterKind, 'search'),
        eq(schema.run.requesterId, searchId),
      ),
    );

const queuedReplayRuns = async () =>
  db
    .select({ id: schema.run.id })
    .from(schema.run)
    .where(
      and(
        eq(schema.run.workspaceId, team.workspaceId.value),
        eq(schema.run.state, 'queued'),
        eq(schema.run.requesterOwner, 'replays'),
        eq(schema.run.requesterKind, 'replay'),
      ),
    );

interface Claimed {
  readonly token: string;
  readonly runId: string;
}

const reportedIn = async (sandboxes: readonly string[] = []): Promise<void> => {
  await http()
    .put(`/api/hosts/${HOST}`)
    .set('Authorization', `Bearer ${POOL_TOKEN}`)
    .send({
      bootId: 'boot_1',
      name: 'search-box',
      release: '0.1.0',
      containerRuntime: 'docker',
      // Five slots: a team's replays run two at a time, as these flows take them.
      capacity: 5,
      running: [],
      ...(sandboxes.length > 0
        ? { sandboxes: sandboxes.map((id) => ({ id })) }
        : {}),
      images: [
        {
          image: IMAGE,
          isDefault: true,
          harnesses: [{ id: 'claude-code', models: [] }],
        },
      ],
    })
    .expect(200);
};

export const claimed = async (): Promise<Claimed | null> => {
  const assignment = await claimedIn();

  return assignment && { token: assignment.token, runId: assignment.runId };
};

// A claim, into a live sandbox of the host when one is named: the next run of a task's working copy goes into the sandbox that keeps it.
export const claimedIn = async (
  sandbox?: string,
): Promise<(Claimed & { readonly sandboxId: string | null }) | null> => {
  await reportedIn(sandbox === undefined ? [] : [sandbox]);

  const answer = await http()
    .post('/api/hosts/claim')
    .set('Authorization', `Bearer ${POOL_TOKEN}`)
    .send({
      host: HOST,
      image: IMAGE,
      ...(sandbox === undefined ? {} : { sandbox }),
    });

  if (answer.status === 204) {
    return null;
  }

  expect(answer.status).toBe(200);

  const assignment = bodyOf<{
    token: string;
    sandboxId?: string | null;
    work: { run: { id: string } };
  }>(answer);

  return {
    token: assignment.token,
    runId: assignment.work.run.id,
    sandboxId: assignment.sandboxId ?? null,
  };
};

export const judged = async (): Promise<void> => {
  await app.get(WorkChangeJudgings).processDue();
  await app.get(WorkChangeJudgings).idle();
};

const toolCalls = (count: number, status: string, from = 0) =>
  Array.from({ length: count }, (_, at) =>
    toolChanged({ id: `call_${from + at}`, title: 'Bash', status }),
  );

const edited = () =>
  toolChanged({
    id: 'call_edit',
    title: 'Edit',
    status: 'completed',
    files: [
      {
        path: '/workspace/api/queue.js',
        operation: 'update',
        before: 'stall()\n',
        after: 'drainInOrder()\n',
      },
    ],
  });

export const finished = async (
  { token, runId }: Claimed,
  score: number,
  cost: number,
  errors = 0,
  calls = 0,
  mistake = false,
  edits = false,
): Promise<void> => {
  await bearing(token)
    .post(`/api/runs/${runId}/events`, {
      events: posted(
        said(`Drained it: score(${score}).`),
        ...(mistake ? [said(MISTAKE)] : []),
        ...toolCalls(errors, 'failed'),
        ...toolCalls(calls, 'completed', errors),
        ...(edits ? [edited()] : []),
        spent(cost),
      ),
    })
    .expect(204);
  await bearing(token)
    .post(`/api/runs/${runId}/completion`, {
      exitCode: 0,
      outcome: 'ended',
      handover: { next: 'ship', note: 'Drained.' },
      sessionId: 'session_1',
    })
    .expect(204);
};

export const entryOf = async (
  runId: string,
): Promise<typeof schema.replayEntry.$inferSelect | undefined> =>
  firstOf(
    await db
      .select()
      .from(schema.replayEntry)
      .where(eq(schema.replayEntry.runId, runId)),
  );

interface Planned {
  score: number;
  cost: number;
  errors?: number;
  calls?: number;
  // The run makes the mistake a search's pattern claim is about.
  mistake?: boolean;
  // The run changes a file, so that its change can be compared.
  edits?: boolean;
}

type Plan = (
  replayId: string,
  repeat: number,
  original: string,
) => Planned | Promise<Planned>;

const SETTLE_PAUSE_MS = 50;

const SETTLE_PATIENCE = { still: 20_000, atMost: 120_000 };

const unsettledReplayEntries = async () =>
  db
    .select({
      replayId: schema.replayEntry.replayId,
      position: schema.replayEntry.position,
      runId: schema.replayEntry.runId,
      waiting: schema.replayEntry.waiting,
      claimJudgings: schema.replayEntry.claimJudgings,
    })
    .from(schema.replayEntry)
    .innerJoin(schema.replay, eq(schema.replay.id, schema.replayEntry.replayId))
    .where(
      and(
        eq(schema.replay.workspaceId, team.workspaceId.value),
        inArray(schema.replay.state, ['queued', 'running']),
        or(
          eq(schema.replayEntry.waiting, true),
          and(
            isNotNull(schema.replayEntry.runId),
            isNull(schema.replayEntry.succeeded),
            eq(schema.replayEntry.notRun, false),
          ),
          // A mark of a search's pattern claim still to come.
          sql`${schema.replayEntry.claimJudgings} @> '[{"verdict": null, "unjudged": null}]'::jsonb`,
        ),
      ),
    )
    .orderBy(schema.replayEntry.replayId, schema.replayEntry.position);

// The work that settles entries: the events still to deliver, in turn or again after a failure, and the judgings.
const workToCome = async () => {
  const [deliveries, judgings] = await Promise.all([
    db
      .select({
        event: schema.eventOutbox.kind,
        eventId: schema.eventDelivery.eventId,
        subscriber: schema.eventDelivery.subscriber,
        tries: schema.eventDelivery.attempts,
        dueAt: schema.eventDelivery.dueAt,
        givenUpAt: schema.eventDelivery.deadLetteredAt,
        lastError: schema.eventDelivery.lastError,
      })
      .from(schema.eventDelivery)
      .innerJoin(
        schema.eventOutbox,
        eq(schema.eventOutbox.id, schema.eventDelivery.eventId),
      )
      .where(isNull(schema.eventDelivery.deliveredAt))
      .orderBy(schema.eventDelivery.eventId, schema.eventDelivery.subscriber),
    db
      .select({
        runId: schema.changeJudging.runId,
        judging: schema.changeJudging.attempt,
        tries: schema.changeJudging.jobAttempts,
        dueAt: schema.changeJudging.jobDueAt,
      })
      .from(schema.changeJudging)
      .where(eq(schema.changeJudging.pending, true))
      .orderBy(schema.changeJudging.runId, schema.changeJudging.attempt),
  ]);

  return { deliveries, judgings };
};

type WorkToCome = Awaited<ReturnType<typeof workToCome>>;

const plannedTries = ({ deliveries, judgings }: WorkToCome): Date[] => [
  ...deliveries.flatMap((each) =>
    each.givenUpAt === null ? [each.dueAt] : [],
  ),
  ...judgings.flatMap((each) => each.dueAt ?? []),
];

const LINES_SHOWN = 10;

const linesOf = (what: string, rows: readonly object[]): string[] => [
  `${what}: ${rows.length}`,
  ...rows.slice(0, LINES_SHOWN).map((each) => `  ${JSON.stringify(each)}`),
];

const neverSettled = async (
  open: Awaited<ReturnType<typeof unsettledReplayEntries>>,
  { deliveries, judgings }: WorkToCome,
): Promise<Error> => {
  const runs = await Promise.all(
    open.slice(0, LINES_SHOWN).map(async (each) => ({
      ...each,
      run: nonEmpty(each.runId)
        ? ((await runRowOf(each.runId))?.state ?? 'gone')
        : null,
    })),
  );
  // Those that failed say most.
  const failedFirst = [...deliveries].sort((a, b) => b.tries - a.tries);

  return new Error(
    [
      'the replay entries never settled',
      ...linesOf('open entries', [...runs, ...open.slice(LINES_SHOWN)]),
      ...linesOf('events to deliver', failedFirst),
      ...linesOf('judgings to do', judgings),
    ].join('\n'),
  );
};

const REPLAY_STARTS = [
  'replays.start-planned-search-replays',
  'replays.start-replay-of-started-check',
  'replays.start-oracle-after-baseline',
];

const replaysStarted = async (): Promise<boolean> => {
  const rows = await db
    .select({ deliveredAt: schema.eventDelivery.deliveredAt })
    .from(schema.eventDelivery)
    .where(inArray(schema.eventDelivery.subscriber, REPLAY_STARTS));

  return rows.every((each) => each.deliveredAt !== null);
};

const ORACLE_SCORE = 5;

const ORACLE_COST = 0.1;

interface Held {
  readonly claim: Claimed;
  // What the control plane answered once the run was no longer this runner's.
  refusedWith: number | null;
}

const heldSearchRuns: Held[] = [];

const runRowOf = async (runId: string) =>
  firstOf(await db.select().from(schema.run).where(eq(schema.run.id, runId)));

const heldBack = async (assignment: Claimed): Promise<void> => {
  const row = await runRowOf(assignment.runId);

  if (row?.requesterKind !== 'search') {
    throw new Error(`claimed ${assignment.runId}, which is no replay run`);
  }

  heldSearchRuns.push({ claim: assignment, refusedWith: null });
};

const NO_LONGER_LEASED = [401, 404];

// A runner that works on a run says so all the time, or the lease runs out and its token with it.
const renewed = async (held: Held): Promise<void> => {
  if (held.refusedWith !== null) {
    return;
  }

  const { status } = await bearing(held.claim.token).post(
    `/api/runs/${held.claim.runId}/lease`,
  );

  if (NO_LONGER_LEASED.includes(status)) {
    held.refusedWith = status;
  }
};

const heldRunsRenewed = async (): Promise<void> => {
  for (const each of heldSearchRuns) {
    await renewed(each);
  }
};

const takenHeld = async (
  searchId: string,
  iteration: number,
): Promise<Claimed | null> => {
  for (const [place, each] of heldSearchRuns.entries()) {
    const { runId } = each.claim;
    const row = await runRowOf(runId);

    if (
      row?.requesterId === searchId &&
      row.requesterToken === String(iteration)
    ) {
      heldSearchRuns.splice(place, 1);
      await renewed(each);

      if (each.refusedWith !== null) {
        throw new Error(
          `search run ${runId} (iteration ${iteration} of search ${searchId}) was held back and is no longer claimed: it is ${row.state}, and renewing its lease answered ${each.refusedWith}`,
        );
      }

      return each.claim;
    }
  }

  return null;
};

const isOracle = async (replayId: string): Promise<boolean> => {
  const row = await replayRow(replayId);

  return row !== undefined && row.answers !== null;
};

const settled = async (): Promise<boolean> => {
  const waitsOnFor = patienceOf(SETTLE_PATIENCE);

  for (;;) {
    await heldRunsRenewed();
    await judged();
    await app.get(DispatchReplayRuns).processDue();

    if ((await queuedReplayRuns()).length > 0) {
      return false;
    }

    const open = await unsettledReplayEntries();

    if (open.length === 0) {
      return true;
    }

    const work = await workToCome();

    if (!waitsOnFor({ open, work }, plannedTries(work))) {
      throw await neverSettled(open, work);
    }

    await new Promise((resolve) => setTimeout(resolve, SETTLE_PAUSE_MS));
  }
};

export const oraclesForgotten = async (): Promise<void> => {
  await db
    .delete(schema.replay)
    .where(
      and(
        eq(schema.replay.workspaceId, team.workspaceId.value),
        isNotNull(schema.replay.answers),
      ),
    );
};

export const drained = async (plan: Plan): Promise<void> => {
  await eventually(replaysStarted, WITHIN);

  for (let turn = 0; turn < 200; turn += 1) {
    await heldRunsRenewed();
    await app.get(DispatchReplayRuns).processDue();

    if ((await queuedReplayRuns()).length === 0) {
      if (await settled()) {
        return;
      }
      continue;
    }

    const assignment = await claimed();

    if (!assignment) {
      continue;
    }

    const entry = await entryOf(assignment.runId);

    if (!entry) {
      await heldBack(assignment);
      continue;
    }

    const planned = await plan(
      entry.replayId,
      entry.repeat,
      entry.originalRunId,
    );

    await finished(
      assignment,
      (await isOracle(entry.replayId)) ? ORACLE_SCORE : planned.score,
      planned.cost,
      planned.errors,
      planned.calls,
      planned.mistake,
      planned.edits,
    );
    await judged();
  }

  throw new Error('the replay runs never drained');
};

export const replayEnded = (
  replayId: string,
): Promise<
  Exclude<(typeof schema.replay.$inferSelect)['state'], 'queued' | 'running'>
> =>
  eventually(async () => {
    await judged();
    const state = (await replayRow(replayId))?.state;

    return state !== 'queued' && state !== 'running' ? state : null;
  }, WITHIN);

export const leasedSearchRun = async (
  searchId: string,
  iteration: number,
): Promise<Claimed> => {
  const held = await takenHeld(searchId, iteration);

  if (held) {
    return held;
  }

  await eventually(async () => {
    await app.get(AdvanceSearches).processDue();
    const runs = await searchRunsOf(searchId);

    return runs.some(
      (each) =>
        each.state === 'queued' && each.requesterToken === String(iteration),
    );
  }, WITHIN);

  for (;;) {
    const assignment = present(await claimed());
    const entry = await entryOf(assignment.runId);

    if (entry && (await isOracle(entry.replayId))) {
      await finished(assignment, ORACLE_SCORE, ORACLE_COST);
      await judged();
      continue;
    }

    expect((await runRowOf(assignment.runId))?.requesterId).toBe(searchId);

    return assignment;
  }
};

export const endedSearchRun = async (
  { token, runId }: Claimed,
  failed = false,
  cost = 0.05,
): Promise<void> => {
  await bearing(token)
    .post(`/api/runs/${runId}/events`, {
      events: posted(spent(cost)),
    })
    .expect(204);
  await bearing(token)
    .post(`/api/runs/${runId}/completion`, {
      exitCode: failed ? 1 : 0,
      outcome: failed ? 'failed' : 'ended',
      handover: failed ? undefined : { next: 'review', note: 'Proposed.' },
      sessionId: 'session_1',
    })
    .expect(204);
};

export const liveBlock = (): Promise<LineDefinitionStation> =>
  writtenStation(app, DELIVERY, 'build');

export const proposing = (assignment: Claimed, body: object): Test =>
  bearing(assignment.token).post(
    `/api/runs/${assignment.runId}/search-candidates`,
    body,
  );

export const auditOf = async (
  searchId: string,
): Promise<(typeof schema.configurationChange.$inferSelect)[]> =>
  db
    .select()
    .from(schema.configurationChange)
    .where(eq(schema.configurationChange.resourceId, searchId))
    .orderBy(schema.configurationChange.seq);

const handledAgain = async <T>(
  handle: () => Promise<T>,
  attempts = 3,
): Promise<T> => {
  try {
    return await handle();
  } catch (error) {
    if (
      attempts > 1 &&
      typeof error === 'object' &&
      error !== null &&
      'kind' in error &&
      error.kind === 'conflict'
    ) {
      return handledAgain(handle, attempts - 1);
    }

    throw error;
  }
};

export const delivered = async (event: DomainEvent): Promise<void> => {
  for (const each of app.get(EventSubscribers).subscribersHearing(event.kind)) {
    for (const raised of await handledAgain(() =>
      each.handle(event, anOutboxRecord()),
    )) {
      await delivered(raised);
    }
  }
};

// oxlint-disable-next-line import/no-mutable-exports -- openSearchFlow sets it in beforeAll; specs read the live binding
export let tenTasks: Original[];
// oxlint-disable-next-line import/no-mutable-exports -- openSearchFlow sets it in beforeAll; specs read the live binding
export let fiveTasks: Original[];

// An oracle replay plays every run of the baseline once more and decides nothing in a search. For flows that read nothing of it.
export const withoutOracles = (
  module: TestingModuleBuilder,
): TestingModuleBuilder =>
  module
    .overrideProvider(StartOracleReplay)
    .useValue(
      partial<StartOracleReplay>({ baselineEnded: async () => undefined }),
    );

const fewestProvableTasks = (): number => {
  let tasks = 1;

  while (heldOutShareOf(tasks) < MIN_PAIRED_TASKS) {
    tasks += 1;
  }

  return tasks;
};

// The fewest tasks a candidate can pass every gate on: enough that a search holds out as many as a proven gain needs.
export const PROVABLE_TASKS = fewestProvableTasks();

export const openSearchFlow = (
  overriding: (module: TestingModuleBuilder) => TestingModuleBuilder = (
    module,
  ) => module,
  env: Partial<Env> = {},
): void => {
  beforeAll(async () => {
    github.files.clear();
    // The line's declared source says what its live config says, so a search finds no drift there (DOP-15).
    gitHubEmptied();
    heldSearchRuns.length = 0;
    app = await openApp(
      (module) =>
        overriding(
          module
            .overrideProvider(WORKING_COPY_ARCHIVE_STORE)
            .useValue(archiveStore)
            .overrideProvider(ATTACHMENT_STORE)
            .useValue(attachmentStore)
            .overrideProvider(CHANGE_JUDGE_SESSIONS)
            .useValue(judge)
            .overrideProvider(SIDE_BY_SIDE_JUDGE_SESSIONS)
            .useValue(tiedPairJudge)
            .overrideProvider(REPOSITORY_CONTENTS)
            .useValue(repositoryContents)
            .overrideProvider(PULL_REQUESTS)
            .useValue(pullRequests)
            .overrideProvider(WORKSPACE_CONNECTIONS)
            .useValue(connectedToGitHub),
        ),
      { env },
    );
    db = app.get(DRIZZLE);
    team = await createTeam(
      db,
      app.get(DrizzleTaskRepository),
      `search-flow-${randomUUID().slice(0, 8)}`,
    );

    await db.insert(schema.line).values({
      id: DELIVERY,
      workspaceId: team.workspaceId.value,
      teamId: team.teamId.value,
      key: 'delivery',
      name: 'Delivery',
      source: { repository: CONFIG, path: CONFIG_FILE },
      // Asks before filing, as every line did before DOP-1.
      maintenanceFileDefault: 'ask',
    });
    await db.insert(schema.lineRepository).values({
      lineId: DELIVERY,
      repository: Repository.of('acme/api').value,
    });
    const judged = {
      claims: CLAIMS,
      passThreshold: 1,
    };
    await insertStations(db, [
      {
        id: randomUUID(),
        workspaceId: team.workspaceId.value,
        lineId: DELIVERY,
        key: 'backlog',
        name: 'Backlog',
        position: 0,
        kind: 'backlog',
      },
      {
        id: BUILD,
        workspaceId: team.workspaceId.value,
        lineId: DELIVERY,
        key: 'build',
        name: 'Build',
        position: 1,
        kind: 'work',
        harness: 'claude-code',
        agentPrompt: 'Build it.',
        judge: judged,
      },
      {
        id: POLISH,
        workspaceId: team.workspaceId.value,
        lineId: DELIVERY,
        key: 'polish',
        name: 'Polish',
        position: 2,
        kind: 'work',
        harness: 'claude-code',
        agentPrompt: 'Polish it.',
        judge: judged,
      },
      {
        id: SHIP,
        workspaceId: team.workspaceId.value,
        lineId: DELIVERY,
        key: 'ship',
        name: 'Ship',
        position: 3,
        kind: 'work',
        harness: 'claude-code',
      },
      {
        id: randomUUID(),
        workspaceId: team.workspaceId.value,
        lineId: DELIVERY,
        key: 'completed',
        name: 'Completed',
        position: 4,
        kind: 'completed',
      },
    ]);
    await db.insert(schema.stationRoute).values([
      { stationId: BUILD, toStationId: SHIP },
      { stationId: POLISH, toStationId: SHIP },
    ]);

    await http()
      .post(
        `/api/v1/resources/workspaces/${team.workspaceId.value}/runner-pools`,
      )
      .set(TEST_USER_HEADER, team.owner.value)
      .set('Idempotency-Key', randomUUID())
      .send({ key: 'hosts', labels: ['linux'], token: POOL_TOKEN })
      .expect(201);
    await reportedIn();

    tenTasks = [];
    for (let each = 0; each < 10; each += 1) {
      tenTasks.push(await anOriginal());
    }
    fiveTasks = [];
    for (let each = 0; each < 5; each += 1) {
      fiveTasks.push(await anOriginal());
    }
  }, 120_000);

  afterAll(async () => {
    await app.close();
  });
};

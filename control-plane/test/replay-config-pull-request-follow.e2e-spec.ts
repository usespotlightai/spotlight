import { randomUUID } from 'node:crypto';

import { RepositoryUnreachableError } from '@github/application/errors/repository-unreachable.error';
import {
  STATION_CONFIG_PULL_REQUESTS,
  type StationConfigPullRequestsPort,
} from '@insights/application/ports/station-config-pull-requests.port';
import { ConfigFingerprint } from '@insights/domain/value-objects/config-fingerprint.vo';
import {
  LINE_RESOURCES,
  type LineResourcesPort,
} from '@lines/application/ports/line-resources.port';
import { AdvanceSearches } from '@replays/application/services/advance-searches.service';
import { CloseStaleConfigPullRequests } from '@replays/application/services/close-stale-config-pull-requests.service';
import { OpenConfigPullRequests } from '@replays/application/services/open-config-pull-requests.service';
import { ReconcileConfigPullRequests } from '@replays/application/services/reconcile-config-pull-requests.service';
import { DrizzleConfigPullRequestRepository } from '@replays/infrastructure/persistence/drizzle/repositories/config-pull-request.repository';
import {
  PULL_REQUEST_CLOSED,
  type PullRequestClosedIntegrationEvent,
} from '@shared-kernel/application/integration-events/pull-request-closed.integration-event';
import {
  PULL_REQUEST_REOPENED,
  type PullRequestReopenedIntegrationEvent,
} from '@shared-kernel/application/integration-events/pull-request-reopened.integration-event';
import { firstOf } from '@shared-kernel/domain/item-at';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import {
  STATION_CONFIG_CANDIDATES,
  type StationConfigCandidatesPort,
} from '@work/application/ports/station-config-candidates.port';
import { DrizzleQueryError, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { autoSearched } from './support/app';
import { dueNow, scheduleOf } from './support/auto-searches';
import { bodyOf } from './support/body';
import { eventually } from './support/eventually';
import * as schema from './support/schema';
import {
  ADVISE_ON_STALL,
  anOriginal,
  app,
  BUILD,
  CONFIG,
  CONFIG_FILE,
  CONFIG_LINE,
  createSet,
  DELIVERY,
  db,
  delivered,
  drained,
  endedSearchRun,
  GITHUB_ID_BASE,
  github,
  judged,
  leasedSearchRun,
  noticesSince,
  openSearchFlow,
  POLISH,
  PROMPT_FILE,
  proposing,
  replayEnded,
  searchedAt,
  searchOf,
  searchRow,
  searchState,
  startSearch,
  subscriberDone,
  team,
  teamNotices,
  WITHIN,
} from './support/search-flow';
import { lineChangedOf } from './support/stations';

openSearchFlow();

const HOUR_MS = 60 * 60_000;

const liveAt = async (stationId = BUILD) => {
  const live = await app
    .get<StationConfigCandidatesPort>(STATION_CONFIG_CANDIDATES)
    .live(DELIVERY, stationId);

  if (!live) {
    throw new Error(`station ${stationId} is not live`);
  }

  return live;
};

const writtenAt = async (stationId = BUILD) => {
  const row = firstOf(
    await db
      .select({ key: schema.station.key })
      .from(schema.station)
      .where(eq(schema.station.id, stationId)),
  );
  const record = await app
    .get<LineResourcesPort>(LINE_RESOURCES)
    .withId(LineId.of(DELIVERY));
  const station = record?.definition.stations.find(
    (each) => each.key === row?.key,
  );

  if (!station) {
    throw new Error(`station ${stationId} is not written`);
  }

  return station;
};

const prompted = async (prompt: string): Promise<string> => {
  await db
    .update(schema.station)
    .set({ agentPrompt: prompt })
    .where(eq(schema.station.id, BUILD));

  return (await liveAt()).config.fingerprint;
};

const lineChanged = async () =>
  delivered(await lineChangedOf(db, DELIVERY, [BUILD]));

interface OnGitHub {
  readonly at?: Date;
  readonly repository?: string;
  readonly gitHubId?: number | null;
  readonly workspaceId?: string;
}

const onGitHub = (number: number, over: OnGitHub) => {
  const repository = over.repository ?? CONFIG;

  return {
    workspaceId: over.workspaceId ?? team.workspaceId.value,
    pullRequest: `https://github.com/${repository}/pull/${number}`,
    repository,
    gitHubId:
      over.gitHubId === undefined ? GITHUB_ID_BASE + number : over.gitHubId,
  };
};

const closedOnGitHub = (
  number: number,
  merged: boolean,
  over: OnGitHub = {},
) => {
  const closed: PullRequestClosedIntegrationEvent = {
    kind: PULL_REQUEST_CLOSED,
    ...onGitHub(number, over),
    closedAt: (over.at ?? new Date()).toISOString(),
    ...(merged
      ? { merged: true, mergeCommit: `merge_${number}` }
      : { merged: false, mergeCommit: null }),
  };

  return delivered(closed);
};

const reopenedOnGitHub = (number: number, over: OnGitHub = {}) => {
  const reopened: PullRequestReopenedIntegrationEvent = {
    kind: PULL_REQUEST_REOPENED,
    ...onGitHub(number, over),
    reopenedAt: (over.at ?? new Date()).toISOString(),
  };

  return delivered(reopened);
};

const anOpenedPullRequest = async (input: {
  readonly number: number;
  readonly basedOn: string;
  readonly proposing: string;
  readonly stationId?: string;
  readonly checkedAt?: Date;
  readonly madeFiles?: readonly string[];
}): Promise<string> => {
  const id = randomUUID();
  const at = new Date();

  await db.insert(schema.configPullRequest).values({
    id,
    workspaceId: team.workspaceId.value,
    teamId: team.teamId.value,
    searchId: randomUUID(),
    candidateId: randomUUID(),
    lineId: DELIVERY,
    stationId: input.stationId ?? BUILD,
    stationKey: input.stationId === POLISH ? 'polish' : 'build',
    candidateName: `candidate-${input.number}`,
    repository: CONFIG,
    path: CONFIG_FILE,
    branch: `spotlight/search-${input.number}`,
    state: 'opened',
    open: true,
    url: `https://github.com/${CONFIG}/pull/${input.number}`,
    number: input.number,
    hostId: GITHUB_ID_BASE + input.number,
    basedOn: input.basedOn,
    proposing: input.proposing,
    checkedAt: input.checkedAt ?? at,
    madeFiles: input.madeFiles ? [...input.madeFiles] : null,
    retries: 0,
    createdAt: at,
    updatedAt: at,
  });

  return id;
};

const pullRequestRow = async (id: string) =>
  firstOf(
    await db
      .select()
      .from(schema.configPullRequest)
      .where(eq(schema.configPullRequest.id, id)),
  );

const staleAfterChange = async (
  number: number,
  prompt: string,
): Promise<string> => {
  const id = await anOpenedPullRequest({
    number,
    basedOn: (await liveAt()).config.fingerprint,
    proposing: 'f'.repeat(64),
  });

  await prompted(prompt);
  await lineChanged();

  return id;
};

const closedAfterJob = (id: string, state = 'closed') =>
  eventually(async () => {
    await app.get(CloseStaleConfigPullRequests).processDue();
    return (await pullRequestRow(id))?.state === state;
  }, WITHIN);

const pullRequestsOf = (searchId: string) =>
  db
    .select()
    .from(schema.configPullRequest)
    .where(eq(schema.configPullRequest.searchId, searchId));

const finishedWith = async (
  search: { id: string; seedReplayId: string },
  name: string,
  stationId = BUILD,
): Promise<void> => {
  await drained(() => ({ score: 2, cost: 0.1 }));
  expect(await replayEnded(search.seedReplayId)).toBe('finished');

  const agent = await leasedSearchRun(search.id, 1);
  const station = await writtenAt(stationId);
  const proposed = bodyOf<{ replayId: string }>(
    await proposing(agent, {
      name,
      hypothesis: 'Draining in order stops the stall.',
      station: { ...station, prompt: 'Build it, draining in order.\n' },
    }).expect(201),
  );

  await endedSearchRun(agent);
  await drained(() => ({ score: 5, cost: 0.1 }));
  expect(await replayEnded(proposed.replayId)).toBe('finished');
  await eventually(async () => {
    await app.get(AdvanceSearches).processDue();
    return (await searchRow(search.id))?.heldOut.length === 1;
  }, WITHIN);
  await drained(() => ({ score: 5, cost: 0.1 }));
  await eventually(async () => {
    await judged();
    return (await searchState(search.id)) === 'finished';
  }, WITHIN);
};

const seventeenTasks = async (stationId = BUILD) => {
  const tasks = [];

  for (let each = 0; each < 17; each += 1) {
    tasks.push(await anOriginal(stationId));
  }

  return tasks;
};

const silentAfter = async (at: Date) => {
  await eventually(() => subscriberDone(ADVISE_ON_STALL), WITHIN);

  return noticesSince(at);
};

describe('following a config pull request after it opened', () => {
  it('remembers a config a person rejected, restarts the cooldown of the station, and does not propose that config again', async () => {
    await createSet(await seventeenTasks());
    github.files.set(CONFIG_FILE, CONFIG_LINE);
    github.files.set(PROMPT_FILE, 'Build it.');

    const first = await startSearch({
      iterations: 1,
      ceiling: 60,
      objective: 'success',
    });

    await finishedWith(first, 'in-order');

    const opened = firstOf(
      await eventually(async () => {
        await app.get(OpenConfigPullRequests).processDue();
        const rows = await pullRequestsOf(first.id);

        return rows[0]?.state === 'opened' ? rows : null;
      }, WITHIN),
    );

    if (opened === undefined) {
      throw new Error('expected an opened pull request');
    }

    expect(opened).toMatchObject({
      repository: CONFIG,
      number: 1,
      hostId: GITHUB_ID_BASE + 1,
      basedOn: (await liveAt()).config.fingerprint,
    });

    await closedOnGitHub(1, false, { workspaceId: randomUUID() });

    expect((await pullRequestRow(opened.id))?.state).toBe('opened');

    await closedOnGitHub(1, false, {
      gitHubId: null,
      repository: CONFIG.toUpperCase(),
    });

    expect(await pullRequestRow(opened.id)).toMatchObject({
      state: 'closed',
      closedBecause: 'by-person',
    });

    const rejecting = await eventually(async () => {
      const schedule = await scheduleOf(searchedAt());

      return schedule?.lastRejectedAt ? schedule : null;
    }, WITHIN);

    expect(rejecting.rejected).toEqual([opened.proposing]);

    await dueNow(searchedAt(), { lastStartedAt: null });
    await autoSearched(app);

    expect((await scheduleOf(searchedAt()))?.lastSkipReason).toBe('cooldown');

    await db
      .update(schema.stationSearchSchedule)
      .set({ lastRejectedAt: new Date(Date.now() - 2 * HOUR_MS) })
      .where(eq(schema.stationSearchSchedule.stationId, BUILD));

    const secondAt = new Date();
    const second = await startSearch({
      iterations: 1,
      ceiling: 60,
      objective: 'success',
    });

    await finishedWith(second, 'in-order-again');

    expect(
      await eventually(async () => (await searchOf(second.id)).pick, WITHIN),
    ).toEqual({
      outcome: 'declined',
      candidateId: null,
      name: null,
      reason: 'rejected-before',
    });
    expect(await pullRequestsOf(second.id)).toEqual([]);
    expect(github.opened).toHaveLength(1);
    expect(await silentAfter(secondAt)).toEqual([]);

    await reopenedOnGitHub(1);

    expect(await pullRequestRow(opened.id)).toMatchObject({
      state: 'opened',
      closedBecause: null,
    });
    expect(
      await eventually(async () => {
        const schedule = await scheduleOf(searchedAt());

        return schedule?.rejected.length === 0 ? schedule : null;
      }, WITHIN),
    ).toMatchObject({ rejected: [], rejectedAgainst: null });

    // The close it reopened after, delivered again.
    await closedOnGitHub(1, false, { at: new Date(Date.now() - 60_000) });

    expect(await pullRequestRow(opened.id)).toMatchObject({ state: 'opened' });

    await closedOnGitHub(1, false);

    expect(
      await eventually(async () => {
        const schedule = await scheduleOf(searchedAt());

        return schedule?.rejected.length === 1 ? schedule : null;
      }, WITHIN),
    ).toMatchObject({ rejected: [opened.proposing] });

    // Reopened, the pick closes as stale once the live prompt it writes moves on, and the comment names that field (R11-P2-95).
    const agentPrompt =
      firstOf(
        await db
          .select({ agentPrompt: schema.station.agentPrompt })
          .from(schema.station)
          .where(eq(schema.station.id, BUILD)),
      )?.agentPrompt ?? null;

    await reopenedOnGitHub(1);
    await prompted('Build it, another way.\n');
    await lineChanged();
    await closedAfterJob(opened.id);

    expect(await pullRequestRow(opened.id)).toMatchObject({
      closedBecause: 'stale',
      movedFields: ['prompt'],
    });
    expect(github.comments).toContainEqual({
      number: 1,
      body: "Spotlight closed this pull request: the station's live `prompt` changed after the search behind it started.",
    });

    await db
      .update(schema.station)
      .set({ agentPrompt })
      .where(eq(schema.station.id, BUILD));
  }, 600_000);

  it('declines the pick of a search that finishes while a config pull request of its station is open, and tells nobody', async () => {
    await createSet(await seventeenTasks(POLISH), POLISH);

    const searchedFrom = new Date();
    const search = await startSearch(
      { iterations: 1, ceiling: 60, objective: 'success' },
      POLISH,
    );
    const live = (await liveAt(POLISH)).config.fingerprint;

    await anOpenedPullRequest({
      number: 31,
      basedOn: live,
      proposing: 'f'.repeat(64),
      stationId: POLISH,
    });
    await finishedWith(search, 'in-order', POLISH);

    expect(
      await eventually(async () => (await searchOf(search.id)).pick, WITHIN),
    ).toMatchObject({ outcome: 'declined', reason: 'pull-request-open' });
    expect(await pullRequestsOf(search.id)).toEqual([]);
    expect(await silentAfter(searchedFrom)).toEqual([]);
  }, 600_000);

  it('closes a config pull request on GitHub with a comment once the live config of its station changed, keeps it closed as stale, forgets rejected configs, and records a merge that arrives after', async () => {
    const id = await staleAfterChange(21, 'Build it, differently.');
    const notices = await teamNotices();

    expect(await pullRequestRow(id)).toMatchObject({
      state: expect.toBeOneOf(['closing', 'closed']) as unknown,
      closedBecause: 'stale',
    });
    expect(
      await eventually(async () => {
        const schedule = await scheduleOf(searchedAt());

        return schedule?.rejected.length === 0 ? schedule : null;
      }, WITHIN),
    ).toMatchObject({ rejected: [], rejectedAgainst: null });

    await closedAfterJob(id);

    expect(await pullRequestRow(id)).toMatchObject({
      state: 'closed',
      closedBecause: 'stale',
      closeFailureCode: null,
      dueAt: null,
    });
    expect(
      github.closed
        .filter((each) => each.number === 21)
        .map((each) => each.number),
    ).toEqual([21]);
    expect(github.comments.filter((each) => each.number === 21)).toEqual([
      {
        number: 21,
        body: "Spotlight closed this pull request: the station's live config changed after the search behind it started.",
      },
    ]);

    await closedOnGitHub(21, false);

    expect(await pullRequestRow(id)).toMatchObject({
      state: 'closed',
      closedBecause: 'stale',
    });
    expect(await teamNotices()).toEqual(notices);

    await closedOnGitHub(21, true);

    expect(await pullRequestRow(id)).toMatchObject({
      state: 'merged',
      closedBecause: null,
    });
  });

  it('records a merge instead of closing when GitHub says the stale pull request merged before the close job ran', async () => {
    github.statuses.set(24, { state: 'merged', closedAt: new Date() });

    const id = await staleAfterChange(24, 'Build it, merged on GitHub.');

    await closedAfterJob(id, 'merged');

    expect(github.closed.map((each) => each.number)).not.toContain(24);
  });

  it('closes a stale pull request with the failure recorded when GitHub refuses the close for good, and when only the comment fails', async () => {
    github.failing = new RepositoryUnreachableError(CONFIG);

    const refused = await staleAfterChange(25, 'Build it, refused.');

    await closedAfterJob(refused);
    github.failing = null;

    expect(await pullRequestRow(refused)).toMatchObject({
      state: 'closed',
      closedBecause: 'stale',
      closeFailureCode: 'repository-unreachable',
    });

    github.commentFailing = new Error('GitHub is down');

    const uncommented = await staleAfterChange(26, 'Build it, uncommented.');

    await closedAfterJob(uncommented);
    github.commentFailing = null;

    expect(await pullRequestRow(uncommented)).toMatchObject({
      state: 'closed',
      closedBecause: 'stale',
      closeFailureCode: null,
    });
    expect(github.closed.map((each) => each.number)).toContain(26);
    expect(github.comments.map((each) => each.number)).not.toContain(26);
  });

  it('reconciles an opened pull request with GitHub once it went six hours without a check, and keeps one open pull request for each station', async () => {
    const id = await anOpenedPullRequest({
      number: 27,
      basedOn: (await liveAt()).config.fingerprint,
      proposing: 'f'.repeat(64),
    });

    await expect(
      anOpenedPullRequest({
        number: 28,
        basedOn: (await liveAt()).config.fingerprint,
        proposing: 'f'.repeat(64),
      }),
    ).rejects.toThrow(DrizzleQueryError);

    github.statuses.set(27, { state: 'closed', closedAt: new Date() });
    await db
      .update(schema.configPullRequest)
      .set({ checkedAt: new Date(Date.now() - 7 * HOUR_MS) })
      .where(eq(schema.configPullRequest.id, id));

    await eventually(async () => {
      await app.get(ReconcileConfigPullRequests).processDue();
      return (await pullRequestRow(id))?.state === 'closed';
    }, WITHIN);

    expect(await pullRequestRow(id)).toMatchObject({
      state: 'closed',
      closedBecause: 'by-person',
    });
  });

  it('names the merged pull requests whose station may lack the config, though one of them cannot be read', async () => {
    const id = await anOpenedPullRequest({
      number: 28,
      basedOn: (await liveAt()).config.fingerprint,
      proposing: 'f'.repeat(64),
    });
    const mergedAt = new Date();
    await db
      .update(schema.configPullRequest)
      .set({
        stationId: randomUUID(),
        repository: 'acme/',
        state: 'merged',
        mergedAt,
      })
      .where(eq(schema.configPullRequest.id, id));

    try {
      const places = await app
        .get(DrizzleConfigPullRequestRepository)
        .mergedNotTaken(new Date(mergedAt.getTime() - HOUR_MS));

      expect(places.map((each) => each.id.value)).toContain(id);
    } finally {
      await db
        .delete(schema.configPullRequest)
        .where(eq(schema.configPullRequest.id, id));
    }
  });

  it('checks a pull request with GitHub behind one that cannot be read', async () => {
    const opened = async (number: number) =>
      anOpenedPullRequest({
        number,
        basedOn: (await liveAt()).config.fingerprint,
        proposing: 'f'.repeat(64),
      });
    const longAgo = (hours: number) => ({
      checkedAt: new Date(Date.now() - hours * HOUR_MS),
    });
    const bad = await opened(29);
    await db
      .update(schema.configPullRequest)
      .set({ stationId: randomUUID(), repository: 'acme/', ...longAgo(8) })
      .where(eq(schema.configPullRequest.id, bad));
    const good = await opened(30);
    await db
      .update(schema.configPullRequest)
      .set(longAgo(7))
      .where(eq(schema.configPullRequest.id, good));
    github.statuses.set(30, { state: 'closed', closedAt: new Date() });

    try {
      await eventually(async () => {
        await app.get(ReconcileConfigPullRequests).processDue();
        return (await pullRequestRow(good))?.state === 'closed';
      }, WITHIN);

      expect(await pullRequestRow(bad)).toMatchObject({ state: 'opened' });
    } finally {
      await db
        .delete(schema.configPullRequest)
        .where(eq(schema.configPullRequest.id, bad));
    }
  });

  it('never closes a merged config pull request as stale, whether the merge or the change of the live config comes first', async () => {
    const base = await prompted('Build it.');
    const mergedFirst = await prompted('Build it, merged first.');
    await prompted('Build it.');
    const merging = await anOpenedPullRequest({
      number: 22,
      basedOn: base,
      proposing: mergedFirst,
    });

    await closedOnGitHub(22, true);
    await prompted('Build it, merged first.');
    await lineChanged();

    expect(await pullRequestRow(merging)).toMatchObject({ state: 'merged' });

    const changedFirst = await prompted('Build it, changed first.');
    await prompted('Build it, merged first.');
    const changing = await anOpenedPullRequest({
      number: 23,
      basedOn: mergedFirst,
      proposing: changedFirst,
    });

    await prompted('Build it, changed first.');
    await lineChanged();
    await app.get(CloseStaleConfigPullRequests).processDue();

    expect(await pullRequestRow(changing)).toMatchObject({ state: 'opened' });

    const mergedAt = new Date(Date.now() + 1_000);

    await closedOnGitHub(23, true, { at: mergedAt });

    expect(await pullRequestRow(changing)).toMatchObject({
      state: 'merged',
      closedBecause: null,
    });
    expect(
      await eventually(async () => {
        const improved = (await scheduleOf(searchedAt()))?.lastImprovedAt;

        return improved?.getTime() === mergedAt.getTime() ? improved : null;
      }, WITHIN),
    ).toEqual(mergedAt);
    expect(
      github.closed.filter((each) => each.number === 22 || each.number === 23),
    ).toEqual([]);

    await prompted('Build it.');
  });

  it('counts the files a config pull request made for a station once it is merged, and not when it is closed', async () => {
    const basedOn = (await liveAt()).config.fingerprint;
    const madeFiles = (station = BUILD, repository = CONFIG.toUpperCase()) =>
      app
        .get(DrizzleConfigPullRequestRepository)
        .madeFilesAt(StationId.of(station), Repository.of(repository));
    const opened = (number: number) =>
      anOpenedPullRequest({
        number,
        basedOn,
        proposing: 'f'.repeat(64),
        madeFiles: [`prompts/build-${number}.md`],
      });

    await opened(41);

    expect(await madeFiles()).toEqual([]);

    await closedOnGitHub(41, false);

    expect(await madeFiles()).toEqual([]);

    const merged = await opened(42);

    await closedOnGitHub(42, true);

    expect(await pullRequestRow(merged)).toMatchObject({ state: 'merged' });
    expect(await madeFiles()).toEqual(['prompts/build-42.md']);
    expect(await madeFiles(POLISH)).toEqual([]);
    expect(await madeFiles(BUILD, `${CONFIG}-other`)).toEqual([]);
  });
});

describe('the config pull requests Insights shows on a station', () => {
  const closedPullRequest = async (input: {
    readonly number: number;
    readonly proposing: string;
    readonly createdAt: Date;
    readonly stationId?: string;
  }) => {
    const id = randomUUID();

    await db.insert(schema.configPullRequest).values({
      id,
      workspaceId: team.workspaceId.value,
      teamId: team.teamId.value,
      searchId: randomUUID(),
      candidateId: randomUUID(),
      lineId: DELIVERY,
      stationId: input.stationId ?? BUILD,
      stationKey: input.stationId === POLISH ? 'polish' : 'build',
      candidateName: `candidate-${input.number}`,
      repository: CONFIG,
      path: CONFIG_FILE,
      branch: `spotlight/search-${input.number}`,
      state: 'closed',
      open: false,
      url: `https://github.com/${CONFIG}/pull/${input.number}`,
      number: input.number,
      hostId: GITHUB_ID_BASE + input.number,
      basedOn: 'e'.repeat(64),
      proposing: input.proposing,
      checkedAt: input.createdAt,
      closedBecause: 'by-person',
      retries: 0,
      createdAt: input.createdAt,
      updatedAt: input.createdAt,
    });
  };

  it('names the newest pull request Spotlight opened proposing each config at the station, and none for a config it proposed elsewhere', async () => {
    const proposed = '1'.repeat(64);
    const elsewhere = '2'.repeat(64);
    const never = '3'.repeat(64);

    await closedPullRequest({
      number: 91,
      proposing: proposed,
      createdAt: new Date(Date.now() - 2 * HOUR_MS),
    });
    await closedPullRequest({
      number: 92,
      proposing: proposed,
      createdAt: new Date(Date.now() - HOUR_MS),
    });
    await closedPullRequest({
      number: 93,
      proposing: elsewhere,
      createdAt: new Date(Date.now() - HOUR_MS),
      stationId: POLISH,
    });

    const newest = await app
      .get<StationConfigPullRequestsPort>(STATION_CONFIG_PULL_REQUESTS)
      .newestFor(
        {
          workspaceId: team.workspaceId,
          teamId: team.teamId,
          stationId: StationId.of(BUILD),
        },
        [proposed, elsewhere, never].map(ConfigFingerprint.of),
      );

    expect(
      Object.fromEntries([...newest].map(([each, url]) => [each, url.value])),
    ).toEqual({ [proposed]: `https://github.com/${CONFIG}/pull/92` });
  });
});

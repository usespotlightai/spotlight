import { randomUUID } from 'node:crypto';

import {
  LINE_RESOURCES,
  type LineResourcesPort,
} from '@lines/application/ports/line-resources.port';
import { FollowThrough } from '@maintenance/application/services/follow-through.service';
import { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import {
  PATTERNS,
  type PatternRepository,
} from '@maintenance/domain/repositories/pattern.repository';
import { CHANGE_VERDICT_WINDOW_MS } from '@maintenance/domain/services/config-change-verdict';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import {
  STATION_SEARCH_REQUESTS,
  type StationSearchRequestsPort,
} from '@replays/application/ports/station-search-requests.port';
import { AdvanceSearches } from '@replays/application/services/advance-searches.service';
import { OpenConfigPullRequests } from '@replays/application/services/open-config-pull-requests.service';
import {
  PULL_REQUEST_CLOSED,
  type PullRequestClosedIntegrationEvent,
} from '@shared-kernel/application/integration-events/pull-request-closed.integration-event';
import {
  PULL_REQUEST_UPDATED,
  type PullRequestUpdatedIntegrationEvent,
} from '@shared-kernel/application/integration-events/pull-request-updated.integration-event';
import { CLOCK } from '@shared-kernel/application/ports/clock.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { bodyOf } from './support/body';
import { eventually } from './support/eventually';
import * as schema from './support/schema';
import {
  anOriginal,
  app,
  BUILD,
  CONFIG,
  CONFIG_FILE,
  CONFIG_LINE,
  createSet,
  db,
  DELIVERY,
  delivered,
  drained,
  endedSearchRun,
  GITHUB_ID_BASE,
  github,
  judged,
  leasedSearchRun,
  openSearchFlow,
  PROMPT_FILE,
  proposing,
  replayEnded,
  searchRow,
  searchState,
  startSearch,
  team,
  WITHIN,
} from './support/search-flow';

openSearchFlow();

const patterns = () => app.get<PatternRepository>(PATTERNS);

// A station pattern of corrections at the station, filed to a station search as Spotlight files it.
const aSearchedPattern = async (stationId: typeof BUILD): Promise<Pattern> => {
  const memberAt = (task: string) => ({
    correctionId: CorrectionId.of(randomUUID()),
    taskId: TaskId.of(task),
    stationId: StationId.of(stationId),
    at: new Date(Date.now() - 60_000),
  });
  const now = new Date();
  const surfaced = Pattern.ofCorrection({
    id: PatternId.of(randomUUID()),
    workspaceId: team.workspaceId,
    teamId: team.teamId,
    lineId: LineId.of(DELIVERY),
    key: randomUUID(),
    summary: 'Builds drain the queue out of order',
    type: 'station',
    member: memberAt('task_1'),
    surfaces: true,
  })
    .joined(memberAt('task_1'), true)
    .joined(memberAt('task_2'), true);
  const filed = surfaced
    .claimedForSearch(now)
    .filedToSearch(now, new Date(now.getTime() + 1));

  await patterns().add(filed);

  return filed;
};

const patternOf = async (pattern: Pattern): Promise<Pattern> => {
  const found = await patterns().find(pattern.id);

  if (!found) {
    throw new Error(`pattern ${pattern.id.value} is gone`);
  }

  return found;
};

// Asks the active search of the station for the pattern, as the routes of maintenance do.
const asked = async (pattern: Pattern, stationId: typeof BUILD) => {
  const outcome = await app
    .get<StationSearchRequestsPort>(STATION_SEARCH_REQUESTS)
    .request({
      workspaceId: team.workspaceId.value,
      teamId: team.teamId.value,
      lineId: DELIVERY,
      stationId,
      requester: null,
      name: `pattern-${pattern.id.value}`,
      hypothesis: 'Draining the queue in order stops the stall.',
    });

  expect(outcome.outcome).toBe('joined');
};

const writtenAt = async (stationId: typeof BUILD) => {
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

const finishedWith = async (
  search: { id: string; seedReplayId: string },
  stationId: typeof BUILD,
  prompt: string,
): Promise<void> => {
  await drained(() => ({ score: 2, cost: 0.1 }));
  expect(await replayEnded(search.seedReplayId)).toBe('finished');

  const agent = await leasedSearchRun(search.id, 1);
  const station = await writtenAt(stationId);
  const proposed = bodyOf<{ replayId: string }>(
    await proposing(agent, {
      name: `in-order-${randomUUID().slice(0, 6)}`,
      hypothesis: 'Draining in order stops the stall.',
      station: { ...station, prompt },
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

const openedFor = async (searchId: string) =>
  eventually(async () => {
    await app.get(OpenConfigPullRequests).processDue();
    const row = firstOf(
      await db
        .select()
        .from(schema.configPullRequest)
        .where(eq(schema.configPullRequest.searchId, searchId)),
    );

    return row?.state === 'opened' ? row : null;
  }, WITHIN);

const closedOnGitHub = (number: number, merged: boolean, at: Date) => {
  const closed: PullRequestClosedIntegrationEvent = {
    kind: PULL_REQUEST_CLOSED,
    workspaceId: team.workspaceId.value,
    pullRequest: `https://github.com/${CONFIG}/pull/${number}`,
    repository: CONFIG,
    gitHubId: GITHUB_ID_BASE + number,
    closedAt: at.toISOString(),
    ...(merged
      ? { merged: true, mergeCommit: `merge_${number}` }
      : { merged: false, mergeCommit: null }),
  };

  return delivered(closed);
};

const revertedOnGitHub = (number: number, revert: number, at: Date) => {
  const updated: PullRequestUpdatedIntegrationEvent = {
    kind: PULL_REQUEST_UPDATED,
    workspaceId: team.workspaceId.value,
    pullRequest: `https://github.com/${CONFIG}/pull/${number}`,
    repository: CONFIG,
    number,
    title: 'Drain the build queue in order',
    author: 'spotlight[bot]',
    authorIsBot: true,
    branch: 'spotlight/search',
    additions: 1,
    deletions: 1,
    changedFiles: 1,
    openedAt: at.toISOString(),
    state: 'merged',
    closedAt: at.toISOString(),
    updatedAt: at.toISOString(),
    readyForReviewAt: at.toISOString(),
    draftPeriods: [],
    reviews: [],
    reviewComments: 0,
    botComments: [],
    threads: [],
    isRevert: false,
    revertedBy: `https://github.com/${CONFIG}/pull/${revert}`,
    revertedBecause: 'Builds stalled more after it.',
    version: 2,
  };

  return delivered(updated);
};

const searchedAndOpened = async (
  pattern: Pattern,
  stationId: typeof BUILD,
  prompt = 'Build it, draining in order.\n',
) => {
  const originals = [];

  for (let each = 0; each < 17; each += 1) {
    originals.push(await anOriginal(stationId));
  }

  await createSet(originals, stationId);

  const search = await startSearch(
    { iterations: 1, ceiling: 60, objective: 'success' },
    stationId,
  );

  await asked(pattern, stationId);
  await finishedWith(search, stationId, prompt);

  return openedFor(search.id);
};

describe('a pattern follows the config pull request of its search (B2)', () => {
  it('is fixing from the merge with the change to check once its search’s config pull request merged, records a before/after verdict four weeks on, then goes back to the team when a person reverts it', async () => {
    github.files.set(CONFIG_FILE, CONFIG_LINE);
    github.files.set(PROMPT_FILE, 'Build it.');

    const pattern = await aSearchedPattern(BUILD);

    expect((await patternOf(pattern)).awaitsConfigChange).toBe(true);

    const opened = await searchedAndOpened(pattern, BUILD);
    const number = opened.number ?? 0;
    const mergedAt = new Date(Date.now() - 1_000);

    expect((await patternOf(pattern)).awaitsConfigChange).toBe(true);

    await closedOnGitHub(number, true, mergedAt);

    const fixing = await eventually(async () => {
      const read = await patternOf(pattern);

      return read.searchFix ? read : null;
    }, WITHIN);

    expect(fixing).toMatchObject({
      state: 'fixing',
      fixingSince: mergedAt,
      searchFix: {
        pullRequest: { value: opened.url },
        mergedAt,
        verdict: null,
      },
      configFix: { mergedAt, files: ['delivery.tf'], unappliedAt: null },
      history: { filed: 1, merged: 1, closed: 0 },
    });

    // Four weeks on, before any revert, the sweep records a verdict on the change from the corrections before and after the merge.
    const later = new Date(mergedAt.getTime() + CHANGE_VERDICT_WINDOW_MS + 1);
    const clock = app.get<{ now: () => Date }>(CLOCK);
    const now = clock.now.bind(clock);

    clock.now = () => later;
    try {
      await app.get(FollowThrough).processDue();
    } finally {
      clock.now = now;
    }

    expect((await patternOf(pattern)).searchFix?.verdict).toMatchObject({
      kind: 'inconclusive',
      before: { count: 3 },
      after: { count: 0 },
    });

    await revertedOnGitHub(number, number + 100, new Date());

    const reverted = await eventually(async () => {
      const read = await patternOf(pattern);

      return read.state === 'surfaced' ? read : null;
    }, WITHIN);

    expect(reverted).toMatchObject({
      route: null,
      searchFix: null,
      fixRevert: {
        by: { value: `https://github.com/${CONFIG}/pull/${number + 100}` },
        reason: 'Builds stalled more after it.',
        fix: { value: opened.url },
      },
      history: { filed: 1, merged: 0, closed: 1 },
    });
    expect(reverted.searchesAutomatically(new Date())).toBe(false);
    expect(
      firstOf(
        await db
          .select()
          .from(schema.configPullRequest)
          .where(eq(schema.configPullRequest.id, opened.id)),
      ),
    ).toMatchObject({
      state: 'merged',
      mergedAt,
      revertedBy: `https://github.com/${CONFIG}/pull/${number + 100}`,
    });
  }, 300_000);

  it('goes back to the team with the reason once a person closes its search’s config pull request without merging it', async () => {
    const pattern = await aSearchedPattern(BUILD);
    const opened = await searchedAndOpened(
      pattern,
      BUILD,
      'Build it, draining in strict order.\n',
    );

    await closedOnGitHub(opened.number ?? 0, false, new Date());

    const surfaced = await eventually(async () => {
      const read = await patternOf(pattern);

      return read.state === 'surfaced' ? read : null;
    }, WITHIN);

    expect(surfaced).toMatchObject({
      route: null,
      searchFix: null,
      searchEnd: {
        reason: `A person closed the config pull request ${opened.url} without merging it.`,
      },
      history: { filed: 1, merged: 0, closed: 1 },
    });
    expect(surfaced.searchesAutomatically(new Date())).toBe(false);
  }, 300_000);
});

import { randomUUID } from 'node:crypto';

import {
  LINE_RESOURCES,
  type LineResourcesPort,
} from '@lines/application/ports/line-resources.port';
import { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import {
  PATTERNS,
  type PatternRepository,
} from '@maintenance/domain/repositories/pattern.repository';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { fieldOf } from '@platform/json/field-of';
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
import { firstOf, itemAt } from '@shared-kernel/domain/item-at';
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
  owner,
  PROMPT_FILE,
  proposing,
  replayEnded,
  searchRow,
  searchRunsOf,
  searchState,
  startSearch,
  team,
  teamPath,
  turnedOff,
  WITHIN,
} from './support/search-flow';

openSearchFlow();

const HYPOTHESIS =
  'Draining the queue in order stops the stall. Builds then start in the order they came.';

interface LessonRead {
  readonly patternId: string | null;
  readonly verdict: string;
  readonly confidence: string;
  readonly lesson: string;
  readonly evidence: readonly {
    readonly source: string;
    readonly proposerVisible: boolean;
    readonly note: string;
  }[];
}

// A station pattern of corrections at the station, filed to a station search as Spotlight files it.
const aSearchedPattern = async (): Promise<Pattern> => {
  const memberAt = (task: string) => ({
    correctionId: CorrectionId.of(randomUUID()),
    taskId: TaskId.of(task),
    stationId: StationId.of(BUILD),
    at: new Date(Date.now() - 60_000),
    by: 'person' as const,
  });
  const now = new Date();
  const filed = Pattern.ofCorrection({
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
    .joined(memberAt('task_2'), true)
    .claimedForSearch(now)
    .filedToSearch(now, new Date(now.getTime() + 1));

  await app.get<PatternRepository>(PATTERNS).add(filed);

  return filed;
};

// Asks the station's search for the pattern, as the routes of maintenance do.
const asked = async (pattern: Pattern): Promise<void> => {
  const outcome = await app
    .get<StationSearchRequestsPort>(STATION_SEARCH_REQUESTS)
    .request({
      workspaceId: team.workspaceId.value,
      teamId: team.teamId.value,
      lineId: DELIVERY,
      stationId: BUILD,
      requester: null,
      name: `pattern-${pattern.id.value}`,
      hypothesis: 'Draining the queue in order stops the stall.',
    });

  expect(outcome.outcome).toBe('joined');
};

const writtenStation = async () => {
  const row = firstOf(
    await db
      .select({ key: schema.station.key })
      .from(schema.station)
      .where(eq(schema.station.id, BUILD)),
  );
  const record = await app
    .get<LineResourcesPort>(LINE_RESOURCES)
    .withId(LineId.of(DELIVERY));
  const station = record?.definition.stations.find(
    (each) => each.key === row?.key,
  );

  if (!station) {
    throw new Error('the build station is not written');
  }

  return station;
};

const searchFor = async (pattern: Pattern) => {
  const originals = [];

  for (let each = 0; each < 17; each += 1) {
    originals.push(await anOriginal(BUILD));
  }

  await createSet(originals, BUILD);

  const search = await startSearch(
    { iterations: 1, ceiling: 60, objective: 'success' },
    BUILD,
  );

  await asked(pattern);
  await drained(() => ({ score: 2, cost: 0.1 }));
  expect(await replayEnded(search.seedReplayId)).toBe('finished');

  return search;
};

const lessonsOf = async (pattern: Pattern): Promise<LessonRead[]> =>
  bodyOf<LessonRead[]>(
    await owner()
      .get(`${teamPath()}/maintenance/lessons?stationId=${BUILD}`)
      .expect(200),
  ).filter((each) => each.patternId === pattern.id.value);

const closedOnGitHub = (number: number) => {
  const closed: PullRequestClosedIntegrationEvent = {
    kind: PULL_REQUEST_CLOSED,
    workspaceId: team.workspaceId.value,
    pullRequest: `https://github.com/${CONFIG}/pull/${number}`,
    repository: CONFIG,
    gitHubId: GITHUB_ID_BASE + number,
    closedAt: new Date().toISOString(),
    merged: false,
    mergeCommit: null,
  };

  return delivered(closed);
};

describe('the lessons store (C2)', () => {
  it('records what a pattern’s search came to as a lesson, adds why a person declined its pull request, and briefs the next search with what proposers may see of it', async () => {
    github.files.set(CONFIG_FILE, CONFIG_LINE);
    github.files.set(PROMPT_FILE, 'Build it.');

    const pattern = await aSearchedPattern();
    const first = await searchFor(pattern);
    const agent = await leasedSearchRun(first.id, 1);
    const proposed = bodyOf<{ replayId: string }>(
      await proposing(agent, {
        name: `in-order-${randomUUID().slice(0, 6)}`,
        hypothesis: HYPOTHESIS,
        station: {
          ...(await writtenStation()),
          prompt: 'Build it, draining in order.\n',
        },
      }).expect(201),
    );

    await endedSearchRun(agent);
    await drained(() => ({ score: 5, cost: 0.1 }));
    expect(await replayEnded(proposed.replayId)).toBe('finished');
    await eventually(async () => {
      await app.get(AdvanceSearches).processDue();
      return (await searchRow(first.id))?.heldOut.length === 1;
    }, WITHIN);
    await drained(() => ({ score: 5, cost: 0.1 }));
    await eventually(async () => {
      await judged();
      return (await searchState(first.id)) === 'finished';
    }, WITHIN);

    // The search settled with its pick: the gate's verdict is recorded, and proposers may not see it.
    const picked = await eventually(async () => {
      const lesson = firstOf(await lessonsOf(pattern));

      return lesson?.evidence.some((each) => each.source === 'pick') === true
        ? lesson
        : null;
    }, WITHIN);

    expect(picked).toMatchObject({
      verdict: 'helped',
      confidence: 'medium',
      lesson:
        'Helped: a change to the prompt (Draining the queue in order stops the stall.)',
      evidence: [{ source: 'pick', proposerVisible: false }],
    });

    const opened = await eventually(async () => {
      await app.get(OpenConfigPullRequests).processDue();
      const row = firstOf(
        await db
          .select()
          .from(schema.configPullRequest)
          .where(eq(schema.configPullRequest.searchId, first.id)),
      );

      return row?.state === 'opened' ? row : null;
    }, WITHIN);

    await closedOnGitHub(opened.number ?? 0);

    const declined = await eventually(async () => {
      const lesson = firstOf(await lessonsOf(pattern));

      return lesson?.evidence.length === 2 ? lesson : null;
    }, WITHIN);

    expect(itemAt(declined.evidence, 1)).toMatchObject({
      source: 'pull-request',
      ref: opened.url,
      proposerVisible: true,
      finding: null,
      note: `A person closed the config pull request ${opened.url} without merging it.`,
    });

    // The next search of the station for the pattern reads the lesson, without the gate's result. The declined pull request's cooldown is lifted for it.
    await db
      .update(schema.stationSearchSchedule)
      .set({ lastRejectedAt: null })
      .where(eq(schema.stationSearchSchedule.stationId, BUILD));

    const next = await searchFor(pattern);
    const proposer = await leasedSearchRun(next.id, 1);
    const briefing = fieldOf(
      (await searchRunsOf(next.id)).find((each) => each.id === proposer.runId)
        ?.spec,
      'briefing',
    );

    expect(briefing).toContain('## What earlier changes taught');
    expect(briefing).toContain(
      `- When runs show: Builds drain the queue out of order. Unclear: a change to the prompt (Draining the queue in order stops the stall.): confounded, low confidence. A person closed the config pull request ${opened.url} without merging it.`,
    );
    expect(briefing).not.toContain('Passed the held-out gate');

    await endedSearchRun(proposer);
    await turnedOff(next.id);
  }, 300_000);
});

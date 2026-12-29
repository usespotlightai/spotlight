import { AdvanceSearches } from '@replays/application/services/advance-searches.service';
import { OpenConfigPullRequests } from '@replays/application/services/open-config-pull-requests.service';
import {
  PULL_REQUEST_CLOSED,
  type PullRequestClosedIntegrationEvent,
} from '@shared-kernel/application/integration-events/pull-request-closed.integration-event';
import { firstOf } from '@shared-kernel/domain/item-at';
import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';

import { autoSearched } from './support/app';
import {
  activeSearchAt,
  dueNow,
  policyAt,
  scheduleOf,
} from './support/auto-searches';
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
  delivered,
  drained,
  endedSearchRun,
  GITHUB_ID_BASE,
  github,
  judged,
  leasedSearchRun,
  liveBlock,
  openSearchFlow,
  PROMPT_FILE,
  proposing,
  PROVABLE_TASKS,
  replayEnded,
  searchedAt,
  searchRow,
  searchState,
  startSearch,
  team,
  teamNotices,
  WITHIN,
  withoutOracles,
} from './support/search-flow';

openSearchFlow(withoutOracles);

const TERMS = { iterations: 1, ceiling: 60, objective: 'success' } as const;

// The build station's harness, as the line's declared source has it on its default branch.
const harnessIs = (harness: string) =>
  github.files.set(
    CONFIG_FILE,
    CONFIG_LINE.replace(
      'harness   = "claude-code"',
      `harness   = "${harness}"`,
    ),
  );

// The prompt's file is not named as the station's own, so its new text gets one that is.
const made = () => [`teams/core/prompts/${team.slug}/delivery/build.md`];

const pullRequestOf = async (searchId: string) =>
  firstOf(
    await db
      .select()
      .from(schema.configPullRequest)
      .where(eq(schema.configPullRequest.searchId, searchId)),
  );

describe('a picked change whose config pull request the repository stops (DOP-15)', () => {
  beforeAll(async () => {
    const tasks = [];
    for (let each = 0; each < PROVABLE_TASKS; each += 1) {
      tasks.push(await anOriginal());
    }
    await createSet(tasks);
  }, 120_000);

  it('spends nothing on a search while the declared source differs from the live config', async () => {
    harnessIs('codex');
    github.files.set(PROMPT_FILE, 'Build it.');

    await policyAt(searchedAt(), TERMS);
    await dueNow(searchedAt(), { lastStartedAt: null });
    await autoSearched(app);

    expect(await activeSearchAt(searchedAt())).toBeUndefined();
    expect((await scheduleOf(searchedAt()))?.lastSkipReason).toBe(
      'source-drifted',
    );
    expect(
      await db
        .select()
        .from(schema.replaySearch)
        .where(eq(schema.replaySearch.stationId, BUILD)),
    ).toEqual([]);
  }, 60_000);

  it('keeps a pick the file conflicts with, and opens it on the file once the file lets it, noting the drift', async () => {
    harnessIs('claude-code');
    github.files.set(PROMPT_FILE, 'Build it.');

    const { id, seedReplayId } = await startSearch(TERMS);

    await drained(() => ({ score: 2, cost: 0.1 }));
    expect(await replayEnded(seedReplayId)).toBe('finished');

    const agent = await leasedSearchRun(id, 1);
    const proposed = bodyOf<{ candidateId: string; replayId: string }>(
      await proposing(agent, {
        name: 'in-order',
        hypothesis: 'Draining in order stops the stall.',
        station: {
          ...(await liveBlock()),
          prompt: 'Build it, draining in order.\n',
        },
      }).expect(201),
    );

    // Someone changed the prompt in the repository while the search ran, and the pick changes it too.
    github.files.set(PROMPT_FILE, 'Build it, quickly.');
    await endedSearchRun(agent);
    await drained(() => ({ score: 5, cost: 0.1 }));
    expect(await replayEnded(proposed.replayId)).toBe('finished');
    await eventually(async () => {
      await app.get(AdvanceSearches).processDue();
      return (await searchRow(id))?.heldOut.length === 1;
    }, WITHIN);
    await drained(() => ({ score: 5, cost: 0.1 }));
    await eventually(async () => {
      await judged();
      return (await searchState(id)) === 'finished';
    }, WITHIN);

    const blocked = await eventually(async () => {
      await app.get(OpenConfigPullRequests).processDue();
      const row = await pullRequestOf(id);

      return row?.state === 'blocked' ? row : null;
    }, WITHIN);

    expect(blocked).toMatchObject({
      candidateId: proposed.candidateId,
      open: true,
      errorCode: 'base-changed',
      errorAttribute: 'prompt',
      url: null,
    });
    expect(blocked.blockedSince).toBeInstanceOf(Date);
    expect(github.opened).toEqual([]);
    expect(
      await eventually(async () => {
        const notices = await teamNotices();

        return notices.find((each) =>
          each.headline.startsWith(
            'Waiting for the configuration file before opening a pull request for the Build station',
          ),
        );
      }, WITHIN),
    ).toBeDefined();

    // The prompt went back; the harness drifted, which the change leaves alone.
    github.files.set(PROMPT_FILE, 'Build it.');
    harnessIs('codex');

    const merged: PullRequestClosedIntegrationEvent = {
      kind: PULL_REQUEST_CLOSED,
      workspaceId: team.workspaceId.value,
      pullRequest: `https://github.com/${CONFIG}/pull/90`,
      repository: CONFIG,
      gitHubId: GITHUB_ID_BASE + 90,
      closedAt: new Date().toISOString(),
      merged: true,
      mergeCommit: 'merge_90',
    };

    await delivered(merged);

    // The app's own worker can hold it already, so one turn here may leave it to that one.
    const reopened = await eventually(async () => {
      await app.get(OpenConfigPullRequests).processDue();
      const row = await pullRequestOf(id);

      return row?.state === 'opened' ? row : null;
    }, WITHIN);

    expect(reopened).toMatchObject({
      state: 'opened',
      blockedSince: null,
      errorCode: null,
      url: `https://github.com/${CONFIG}/pull/1`,
      madeFiles: made(),
    });
    expect(github.opened).toHaveLength(1);
    expect(
      await eventually(async () => {
        const notices = await teamNotices();

        return notices.find((each) =>
          each.headline.startsWith('Spotlight opened a config pull request'),
        );
      }, WITHIN),
    ).toBeDefined();
    // What said that it waits is resolved with the wait.
    expect(
      await eventually(async () => {
        const [waiting] = await db
          .select()
          .from(schema.notice)
          .where(
            eq(
              schema.notice.subject,
              `station-search ${blocked.stationId} waits for its file ${blocked.id}`,
            ),
          );

        return waiting.resolvedAt;
      }, WITHIN),
    ).toBeInstanceOf(Date);

    const body = github.opened[0]?.body ?? '';

    expect(body).toContain('## The file differs from the live config');
    expect(body).toContain('| `harness` | `claude-code` | `codex` |');
    expect(github.commits[0]?.files[0]?.content).toContain(
      'harness   = "codex"',
    );
    expect(github.commits[0]?.files.map((each) => each.path)).toEqual([
      CONFIG_FILE,
      ...made(),
    ]);
  }, 400_000);
});

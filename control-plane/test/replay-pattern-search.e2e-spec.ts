import { randomUUID } from 'node:crypto';

import { AdvanceSearches } from '@replays/application/services/advance-searches.service';
import { CollectGateTasks } from '@replays/application/services/collect-gate-tasks.service';
import { OpenConfigPullRequests } from '@replays/application/services/open-config-pull-requests.service';
import { PickSearchCandidates } from '@replays/application/services/pick-search-candidates.service';
import { canary as canaryTable } from '@replays/infrastructure/persistence/drizzle/schemas/canary.schema';
import { firstOf } from '@shared-kernel/domain/item-at';
import { and, asc, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { activeSearchAt, policyAt } from './support/auto-searches';
import { bodyOf } from './support/body';
import { eventually } from './support/eventually';
import {
  asked,
  briefingOf,
  openPatternSearchFlow,
  pickedForCanary,
  pickedPullRequestClosed,
  probeRead,
  requests,
  showing,
  startedFor,
  twentyTasks,
} from './support/pattern-search';
import * as schema from './support/schema';
import {
  anOriginal,
  app,
  BUILD,
  createSet,
  db,
  drained,
  endedSearchRun,
  judged,
  leasedSearchRun,
  liveBlock,
  originalsOf,
  owner,
  proposing,
  replayRow,
  searchedAt,
  searchOf,
  searchRow,
  searchState,
  team,
  teamPath,
  tenTasks,
  type Original,
  WITHIN,
} from './support/search-flow';

openPatternSearchFlow();

describe('a station search asked to fix a pattern', () => {
  it('replays the pattern’s tasks first when they join an existing set, and stops the search once they do not show it, and lets its calibrating seed run on to read the station (DOP-10)', async () => {
    await createSet(tenTasks.slice(0, 7));
    await policyAt(searchedAt(), {
      iterations: 1,
      ceiling: 60,
      requestsPerDay: 10,
    });

    const pattern = [
      await anOriginal(),
      await anOriginal(),
      await anOriginal(),
    ];
    const started = await startedFor(`pattern-${randomUUID()}`, [], pattern);
    const seedEntries = async () =>
      db
        .select()
        .from(schema.replayEntry)
        .where(eq(schema.replayEntry.replayId, started.seedReplay.replayId))
        .orderBy(asc(schema.replayEntry.position));
    const patternRuns = new Set(pattern.map((each) => each.runId));
    const placed = await eventually(async () => {
      const entries = await seedEntries();

      return entries.length > 0 ? entries : null;
    }, WITHIN);

    expect(
      placed
        .filter((each) => each.repeat === 1)
        .slice(0, pattern.length)
        .every((each) => patternRuns.has(each.originalRunId)),
    ).toBe(true);

    await drained(() => ({ score: 3, cost: 0.1 }));
    await eventually(
      async () => (await searchState(started.id)) === 'stopped',
      WITHIN,
    );

    const row = await searchRow(started.id);

    expect(row?.stopReason).toBe('not-replay-provable');
    expect(row?.aim?.reproduction).toMatchObject({ tasks: 3, shown: 0 });

    await eventually(async () => {
      await drained(() => ({ score: 3, cost: 0.1 }));
      await judged();

      return (await replayRow(started.seedReplay.replayId))?.state ===
        'finished'
        ? true
        : null;
    }, WITHIN);

    expect((await seedEntries()).every((each) => each.runId !== null)).toBe(
      true,
    );
    expect(
      (await seedEntries())
        .filter(
          (each) => patternRuns.has(each.originalRunId) && each.repeat <= 2,
        )
        .every((each) => each.runId !== null),
    ).toBe(true);
  }, 180_000);

  it('asks for another search of a pattern a day after a person stopped its search, since a stop is no verdict (DOP-11)', async () => {
    await createSet(await twentyTasks());

    const name = `pattern-${randomUUID()}`;
    // Three of the set's tasks, so the others give its held-out split.
    const started = await startedFor(name, [], tenTasks.slice(0, 3));

    await owner().post(`${teamPath()}/searches/${started.id}/stop`).expect(204);
    await eventually(
      async () => (await searchState(started.id)) === 'stopped',
      WITHIN,
    );

    expect((await searchRow(started.id))?.stopReason).toBe('requested');
    expect(
      await requests().progress({
        workspaceId: team.workspaceId.value,
        stationId: BUILD,
        name,
      }),
    ).toMatchObject({ state: 'ended', waitsFor: 'retry' });
  }, 180_000);

  it('refuses a pattern search whose tasks have no run it can replay, before spending on a seed (DOP-10)', async () => {
    const elsewhere = [{ taskId: randomUUID(), runId: randomUUID() }];

    const outcome = await requests().request(
      asked(`pattern-${randomUUID()}`, elsewhere),
    );

    expect(outcome.outcome).toBe('refused');
    expect(outcome.outcome === 'refused' ? outcome.reason : '').toMatch(
      /^None of the pattern’s tasks has a run/,
    );
  });

  it('ends as not provable by replay when the seed does not reproduce the pattern on its tasks, sends the pattern on to a canary, and lets its calibrating seed finish', async () => {
    await createSet(await twentyTasks());
    await policyAt(searchedAt(), {
      iterations: 1,
      ceiling: 60,
      requestsPerDay: 10,
    });

    const name = `pattern-${randomUUID()}`;
    const started = await startedFor(name, []);

    expect(started.objective).toBe('pattern');

    await drained(() => ({ score: 3, cost: 0.1 }));
    await eventually(
      async () => (await searchState(started.id)) === 'stopped',
      WITHIN,
    );

    const row = await searchRow(started.id);

    expect(row?.stopReason).toBe('not-replay-provable');
    expect(row?.aim?.reproduction).toMatchObject({ tasks: 10, shown: 0 });
    expect(row?.gate).toMatchObject({ needed: 6, from: null, tasks: [] });
    expect(
      await requests().progress({
        workspaceId: team.workspaceId.value,
        stationId: BUILD,
        name,
      }),
    ).toMatchObject({ state: 'ended', waitsFor: 'canary' });
    await eventually(async () => {
      await drained(() => ({ score: 3, cost: 0.1 }));
      await judged();

      return (await replayRow(started.seedReplay.replayId))?.state ===
        'finished'
        ? true
        : null;
    }, WITHIN);
  }, 360_000);

  it('ends inconclusive, saying why, when too few new failing tasks come within the wait', async () => {
    const twenty = await twentyTasks();

    await createSet(twenty);

    const patternTasks = twenty.slice(0, 10);
    const name = `pattern-${randomUUID()}`;
    const started = await startedFor(
      name,
      patternTasks.map((each) => each.taskId),
      patternTasks,
    );

    await drained(() => ({ score: 3, cost: 0.1 }));

    const agent = await leasedSearchRun(started.id, 1);
    const block = await liveBlock();

    await proposing(agent, {
      name: 'call-bash',
      hypothesis: 'Telling the agent the tool is Bash stops the failing call.',
      station: { ...block, prompt: 'Build it. The shell tool is Bash.' },
    }).expect(201);
    await endedSearchRun(agent);
    await eventually(async () => {
      await app.get(AdvanceSearches).processDue();
      await drained(() => ({ score: 3, cost: 0.1 }));
      await judged();
      return (await searchState(started.id)) === 'waiting';
    }, WITHIN);

    // The wait began 22 days ago, and only one new task came since.
    const row = await searchRow(started.id);
    const gate = row?.gate;

    if (!gate) {
      throw new Error('The search kept no gate');
    }

    const since = new Date(Date.now() - 22 * 24 * 60 * 60 * 1000);

    await db
      .update(schema.replaySearch)
      .set({ gate: { ...gate, from: since.toISOString() } })
      .where(eq(schema.replaySearch.id, started.id));

    await app.get(CollectGateTasks).lookNow();

    expect(
      await eventually(async () => (await searchOf(started.id)).pick, WITHIN),
    ).toMatchObject({ outcome: 'declined', reason: 'inconclusive' });
    expect(
      await requests().progress({
        workspaceId: team.workspaceId.value,
        stationId: BUILD,
        name,
      }),
    ).toMatchObject({
      state: 'ended',
      waitsFor: 'team',
      reason: expect.stringContaining('waited 21 days for 6 tasks') as unknown,
    });
  }, 300_000);

  // A pattern that came too rarely for new tasks to gate its fix in time: its seed classes it before a canary is chosen (DOP-59).
  const quietlyAsked = async (
    name: string,
    patternTasks: readonly Original[],
  ) => {
    await policyAt(searchedAt(), {
      iterations: 1,
      ceiling: 60,
      requestsPerDay: 20,
    });

    const rare = asked(name, patternTasks);

    expect(
      await requests().request({
        ...rare,
        pattern: rare.pattern && {
          ...rare.pattern,
          recent: { tasks: 7, days: 30 },
        },
      }),
    ).toEqual({ outcome: 'started' });

    const started = await activeSearchAt(searchedAt());

    if (!started) {
      throw new Error('Spotlight started no search for the pattern');
    }

    expect(started.aim).toMatchObject({ proof: 'replay', quiet: true });
    expect(started.gate).toBeNull();
    showing.seedCandidateId = started.seedCandidateId;
    showing.live = new Set();

    return started;
  };

  const proposedOnce = async (searchId: string) => {
    await drained(() => ({ score: 3, cost: 0.1 }));

    const agent = await leasedSearchRun(searchId, 1);
    const block = await liveBlock();

    await proposing(agent, {
      name: 'call-bash',
      hypothesis: 'Telling the agent the tool is Bash stops the failing call.',
      station: { ...block, prompt: 'Build it. The shell tool is Bash.' },
    }).expect(201);
    await endedSearchRun(agent);
    await eventually(async () => {
      await app.get(AdvanceSearches).processDue();
      await drained(() => ({ score: 3, cost: 0.1 }));
      await judged();
      return (await searchState(searchId)) === 'finished';
    }, WITHIN);
  };

  // A station has one config pull request open at a time: a person closes the one a pick opened.
  const pullRequestClosed = async (searchId: string) => {
    await eventually(async () => {
      await app.get(OpenConfigPullRequests).processDue();

      const rows = await db
        .select({
          state: schema.configPullRequest.state,
          searchId: schema.configPullRequest.searchId,
        })
        .from(schema.configPullRequest)
        .where(eq(schema.configPullRequest.stationId, BUILD));

      return (
        rows.some((each) => each.searchId === searchId) &&
        rows.every((each) => each.state !== 'opening')
      );
    }, WITHIN);
    await db
      .update(schema.configPullRequest)
      .set({ state: 'closed', open: false, closedBecause: 'by-person' })
      .where(
        and(
          eq(schema.configPullRequest.stationId, BUILD),
          eq(schema.configPullRequest.open, true),
        ),
      );
  };

  const seedReplaysOf = async (searchId: string, seedCandidateId: string) =>
    db
      .select({ id: schema.replay.id })
      .from(schema.replay)
      .where(
        and(
          eq(schema.replay.searchId, searchId),
          eq(schema.replay.candidateId, seedCandidateId),
        ),
      );

  it('classes a pattern that came too rarely to wait for by its seed first, and proves the fix of one on every task on the held-out tasks, with no canary (DOP-59)', async () => {
    const twenty = await twentyTasks();

    await createSet(twenty);

    const started = await quietlyAsked(
      `rare-${randomUUID()}`,
      twenty.slice(0, 4),
    );
    const heldOut = (await searchRow(started.id))?.split.heldOut ?? [];

    expect(heldOut.length).toBeGreaterThanOrEqual(5);
    expect(
      heldOut.some((entry) =>
        twenty.slice(0, 2).some((each) => each.taskId === entry.taskId),
      ),
    ).toBe(false);

    // The plant is in the station prompt: the live config shows it on every run of every task.
    showing.tasks = new Set(twenty.map((each) => each.taskId));
    await proposedOnce(started.id);

    const row = await searchRow(started.id);

    expect(row?.aim).toMatchObject({ proof: 'replay', quiet: true });
    expect(row?.aim?.reproduction?.shown).toBe(row?.aim?.reproduction?.scored);
    expect(row?.aim?.reproduction?.otherShown).toBe(
      row?.aim?.reproduction?.otherScored,
    );
    expect(row?.gate).toBeNull();
    expect(
      await eventually(async () => (await searchOf(started.id)).pick, WITHIN),
    ).toMatchObject({ outcome: 'picked', name: 'call-bash' });
    expect((await searchRow(started.id))?.pick).not.toHaveProperty('forCanary');
    expect(
      firstOf((await searchRow(started.id))?.pick?.proofs ?? [])?.pattern,
    ).toMatchObject({
      wins: heldOut.length,
      losses: 0,
      passes: true,
      stationWide: true,
    });
    expect(
      await seedReplaysOf(started.id, started.seedCandidateId),
    ).toHaveLength(1);
    await pullRequestClosed(started.id);
  }, 300_000);

  it('goes on as a change for a canary on the same seed when that seed finds a rare pattern hits runs at random (DOP-59)', async () => {
    const twenty = await twentyTasks();

    await createSet(twenty);

    const patternTasks = twenty.slice(0, 4);
    const started = await quietlyAsked(`rare-${randomUUID()}`, patternTasks);

    showing.tasks = new Set();
    await drained(() => ({ score: 3, cost: 0.1 }));
    await eventually(async () => {
      const aim = (await searchRow(started.id))?.aim;

      return aim?.proof === 'canary' ? aim : null;
    }, WITHIN);
    await proposedOnce(started.id);

    const row = await searchRow(started.id);

    expect(row?.stopReason).not.toBe('not-replay-provable');
    expect(row?.aim).toMatchObject({
      proof: 'canary',
      quiet: true,
      reproduction: { shown: 0 },
    });
    expect(
      await seedReplaysOf(started.id, started.seedCandidateId),
    ).toHaveLength(1);
    const seeded = await originalsOf(started.seedReplay.replayId);

    expect(patternTasks.every((each) => seeded.includes(each.runId))).toBe(
      true,
    );
    expect(
      await eventually(async () => (await searchOf(started.id)).pick, WITHIN),
    ).toMatchObject({ outcome: 'picked', name: 'call-bash' });
    await pullRequestClosed(started.id);
  }, 300_000);

  it('briefs the agent on the pattern once the seed reproduces it, waits without a slot for new failing tasks, and picks the candidate the sign test on them proves, showing the gates', async () => {
    const twenty = await twentyTasks();

    await createSet(twenty);

    const patternTasks = twenty.slice(0, 10);
    const name = `pattern-${randomUUID()}`;
    const started = await startedFor(
      name,
      patternTasks.map((each) => each.taskId),
      patternTasks,
    );
    const heldOut = (await searchRow(started.id))?.split.heldOut ?? [];

    expect(heldOut).toHaveLength(6);
    expect(
      heldOut.some((entry) =>
        patternTasks.some((each) => each.taskId === entry.taskId),
      ),
    ).toBe(false);

    await drained(() => ({ score: 3, cost: 0.1 }));

    const agent = await leasedSearchRun(started.id, 1);
    const briefing = briefingOf(
      firstOf(
        await db
          .select({ spec: schema.run.spec })
          .from(schema.run)
          .where(eq(schema.run.id, agent.runId)),
      )?.spec,
    );

    expect(briefing).toContain('## The pattern, and how a run shows it');
    expect(briefing).toContain(
      'The live config’s replays showed the pattern in',
    );

    const block = await liveBlock();
    const fix = bodyOf<{ replayId: string }>(
      await proposing(agent, {
        name: 'call-bash',
        hypothesis:
          'Telling the agent the tool is Bash stops the failing call.',
        station: { ...block, prompt: 'Build it. The shell tool is Bash.' },
      }).expect(201),
    );

    expect(fix.replayId).toBeTruthy();
    await endedSearchRun(agent);
    await eventually(async () => {
      await app.get(AdvanceSearches).processDue();
      await drained(() => ({ score: 3, cost: 0.1 }));
      await judged();
      return (await searchState(started.id)) === 'waiting';
    }, WITHIN);

    const waiting = await searchRow(started.id);

    expect(waiting?.active).toBe(false);
    expect(waiting?.endedAt).toBeNull();
    expect(waiting?.gate?.from).toBeTruthy();
    expect(await activeSearchAt(searchedAt())).toBeUndefined();
    expect(
      await requests().progress({
        workspaceId: team.workspaceId.value,
        stationId: BUILD,
        name,
      }),
    ).toMatchObject({
      state: 'waiting',
      reason: expect.stringContaining(
        'Waiting for 6 more failing runs',
      ) as unknown,
    });

    // Six new tasks the pattern shows on, after the evidence was frozen, and one it does not.
    const fresh: Original[] = [];

    for (let made = 0; made < 7; made += 1) {
      fresh.push(await anOriginal());
    }
    for (const each of fresh.slice(0, 6)) {
      showing.live.add(each.runId);
      showing.tasks.add(each.taskId);
    }

    await app.get(CollectGateTasks).lookNow();

    const gating = await searchRow(started.id);

    expect(gating?.state).toBe('holding-out');
    expect(gating?.gate?.tasks.map((each) => each.taskId).sort()).toEqual(
      fresh
        .slice(0, 6)
        .map((each) => each.taskId)
        .sort(),
    );
    expect(gating?.gate?.seed).toBeTruthy();

    await eventually(async () => {
      await app.get(AdvanceSearches).processDue();
      await drained(() => ({ score: 3, cost: 0.1 }));
      await judged();
      return (await searchState(started.id)) === 'finished';
    }, WITHIN);

    expect(
      await eventually(async () => (await searchOf(started.id)).pick, WITHIN),
    ).toMatchObject({ outcome: 'picked', name: 'call-bash' });
    expect((await searchRow(started.id))?.aim?.reproduction).toMatchObject({
      tasks: 10,
    });
    expect([
      ...new Set(
        await originalsOf(
          (await searchRow(started.id))?.gate?.seed?.replayId ?? '',
        ),
      ),
    ]).toEqual(
      fresh
        .slice(0, 6)
        .map((each) => each.runId)
        .sort(),
    );

    const proof = firstOf((await searchRow(started.id))?.pick?.proofs ?? []);

    expect(proof?.pattern).toMatchObject({
      wins: 6,
      losses: 0,
      ties: 0,
      pValue: 1 / 64,
      candidates: 1,
      passes: true,
    });

    const shown = bodyOf<{
      stations: {
        sets: {
          candidates: {
            name: string;
            search: { proof: { pattern: { wins: number } } | null } | null;
          }[];
        }[];
      }[];
    }>(await owner().get(`${teamPath()}/replayed-candidates`).expect(200))
      .stations.flatMap((station) => station.sets)
      .flatMap((set) => set.candidates)
      .find((each) => each.name === 'call-bash');

    expect(shown?.search?.proof?.pattern.wins).toBe(6);
  }, 600_000);

  it('keeps a candidate its gate tasks could not decide, waits again for new failing tasks, and picks it on them, on 2 when the live config fails every repeat, also for a search that declined it before, and is stopped with its gate’s replays when its request is withdrawn meanwhile (DOP-13, DOP-24)', async () => {
    await pickedPullRequestClosed();

    const twenty = await twentyTasks();

    await createSet(twenty);

    const patternTasks = twenty.slice(0, 10);
    const name = `pattern-${randomUUID()}`;
    const started = await startedFor(
      name,
      patternTasks.map((each) => each.taskId),
      patternTasks,
    );

    await drained(() => ({ score: 3, cost: 0.1 }));

    const agent = await leasedSearchRun(started.id, 1);
    const block = await liveBlock();

    await proposing(agent, {
      name: 'call-bash',
      hypothesis: 'Telling the agent the tool is Bash stops the failing call.',
      station: { ...block, prompt: 'Build it. The shell tool is Bash.' },
    }).expect(201);
    await endedSearchRun(agent);
    await eventually(async () => {
      await app.get(AdvanceSearches).processDue();
      await drained(() => ({ score: 3, cost: 0.1 }));
      await judged();
      return (await searchState(started.id)) === 'waiting';
    }, WITHIN);

    // Six new failing tasks, but the live config's replays show the pattern on only three: three wins and three ties cannot pass.
    const newTasks = async (count: number, seedShows: number) => {
      const made: Original[] = [];

      for (let at = 0; at < count; at += 1) {
        const each = await anOriginal();

        made.push(each);
        showing.live.add(each.runId);
        if (at < seedShows) {
          showing.tasks.add(each.taskId);
        }
      }

      return made;
    };
    // The first two come alone: the live config's replays of them show the pattern on only one, so the gate keeps waiting for six.
    await newTasks(2, 1);
    const probed = await probeRead(started.id);

    expect(probed.gate?.probe).toMatchObject({ everyRepeat: false });
    expect(probed.gate?.probe?.tasks).toHaveLength(2);
    expect(
      await requests().progress({
        workspaceId: team.workspaceId.value,
        stationId: BUILD,
        name,
      }),
    ).toMatchObject({
      state: 'waiting',
      reason: expect.stringContaining(
        'Waiting for 4 more failing runs',
      ) as unknown,
    });

    await newTasks(4, 2);
    await app.get(CollectGateTasks).lookNow();

    const reopened = await eventually(async () => {
      await app.get(AdvanceSearches).processDue();
      await drained(() => ({ score: 3, cost: 0.1 }));
      await judged();
      const row = await searchRow(started.id);

      return (row?.gate?.keep?.length ?? 0) > 0 ? row : null;
    }, WITHIN);

    expect(reopened.state).toBe('finished');
    expect(reopened.pick).toBeNull();
    expect(
      await requests().progress({
        workspaceId: team.workspaceId.value,
        stationId: BUILD,
        name,
      }),
    ).toMatchObject({
      state: 'waiting',
      reason: expect.stringContaining(
        'Waiting for 6 more failing runs',
      ) as unknown,
    });

    // Two new tasks the live config fails on every repeat: the gate replays the candidate on them alone, against that probe.
    await newTasks(2, 2);
    await eventually(async () => {
      await app.get(CollectGateTasks).lookNow();
      await drained(() => ({ score: 3, cost: 0.1 }));
      await judged();
      return (await searchOf(started.id)).pick ?? null;
    }, WITHIN);

    expect((await searchOf(started.id)).pick).toMatchObject({
      outcome: 'picked',
      name: 'call-bash',
    });

    const gated = await searchRow(started.id);

    expect(gated?.gate?.probe?.everyRepeat).toBe(true);
    expect(gated?.gate?.seed?.replayId).toBe(
      gated?.gate?.probe?.replay.replayId,
    );
    expect(gated?.gate?.tasks).toHaveLength(2);
    expect(firstOf(gated?.pick?.proofs ?? [])?.pattern).toMatchObject({
      wins: 2,
      losses: 0,
      ties: 0,
      pValue: 1 / 256 + 1 / 32,
      passes: true,
      bar: { kind: 'every-repeat', tasks: 2, instead: 6, repeats: 2 },
    });

    // A search that declined its candidate as not proven before this rule: its pick is taken back and its gate reopened.
    // As search a81d7bb9: one win and one tie on its held-out pattern tasks.
    const picked = (await searchRow(started.id))?.pick;

    await db
      .update(schema.replaySearch)
      .set({
        gate: null,
        pick: {
          outcome: 'declined',
          reason: 'pattern-not-proven',
          proofs: (picked?.proofs ?? []).map((each) => ({
            ...each,
            pattern: each.pattern && {
              ...each.pattern,
              wins: 1,
              losses: 0,
              ties: 1,
              pValue: 0.5,
              passes: false,
            },
          })),
        },
      })
      .where(eq(schema.replaySearch.id, started.id));
    await app.get(PickSearchCandidates).reconsiderNow();

    expect(await searchRow(started.id)).toMatchObject({
      state: 'finished',
      pick: null,
      gate: { keep: [expect.any(String) as unknown] },
    });

    // Its gate replays two new tasks when the request is withdrawn: it stays finished, and what it replays is cancelled as the event is delivered, with no look of the sweeper.
    await newTasks(2, 2);

    const again = await eventually(async () => {
      await app.get(CollectGateTasks).lookNow();
      const probe = (await searchRow(started.id))?.gate?.probe;

      return probe && (await replayRow(probe.replay.replayId)) ? probe : null;
    }, WITHIN);
    const replayId = again.replay.replayId;

    expect((await replayRow(replayId))?.state).not.toBe('stopped');

    await requests().withdraw({
      workspaceId: team.workspaceId.value,
      stationId: BUILD,
      names: [name],
    });
    await eventually(
      async () => (await replayRow(replayId))?.state === 'stopped',
      WITHIN,
    );

    expect(await searchRow(started.id)).toMatchObject({
      state: 'finished',
      stopReason: 'iterations-spent',
      pick: { outcome: 'declined', reason: 'inconclusive' },
      gate: { closed: true, stoppedFor: 'requested' },
    });
    expect(
      await requests().progress({
        workspaceId: team.workspaceId.value,
        stationId: BUILD,
        name,
      }),
    ).toMatchObject({
      state: 'ended',
      waitsFor: 'retry',
      reason: expect.stringContaining(
        'Someone stopped the search before it ended.',
      ) as unknown,
    });
  }, 800_000);

  it('proposes one change for a pattern no replay can show, calibrating the station in its seed and replaying its candidate only on the other tasks, and starts its canary once the pull request opens (R10-33)', async () => {
    const name = `unused-${randomUUID()}`;
    // The line leaves its canary month out, so Spotlight sizes it up to the 400 USD search month: another canary-aimed search holding 200 USD leaves room, where 4 × the 60 USD search ceiling, 240 USD, once refused it (R11 F19).
    const started = await pickedForCanary(
      name,
      'merge',
      undefined,
      undefined,
      undefined,
      { ceiling: 400, canaryHeld: 200 },
    );

    const canary = await eventually(async () => {
      await app.get(OpenConfigPullRequests).processDue();

      return (
        firstOf(
          await db
            .select()
            .from(canaryTable)
            .where(eq(canaryTable.searchId, started.id)),
        ) ?? null
      );
    }, WITHIN);

    expect(canary.approval).toEqual({ by: 'spotlight' });
    // Never reviewed, so a person merges it, whatever the line says.
    expect(canary.onPass).toBe('suggest');
    expect(
      await requests().progress({
        workspaceId: team.workspaceId.value,
        stationId: BUILD,
        name,
      }),
    ).toMatchObject({ state: 'proposed' });
  }, 600_000);
});

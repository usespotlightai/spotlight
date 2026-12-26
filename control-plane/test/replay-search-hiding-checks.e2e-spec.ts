import { AdvanceSearches } from '@replays/application/services/advance-searches.service';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import type { Answer, Problem } from './support/app';
import { bodyOf } from './support/body';
import { eventually } from './support/eventually';
import { startedReplay } from './support/replays';
import * as schema from './support/schema';
import {
  createSet,
  db,
  drained,
  endedSearchRun,
  judged,
  leasedSearchRun,
  liveBlock,
  openSearchFlow,
  owner,
  proposing,
  replayEnded,
  replayRow,
  searchOf,
  searchRow,
  searchState,
  startSearch,
  subscriberDone,
  teamNotices,
  teamPath,
  tenTasks,
  WITHIN,
  app,
} from './support/search-flow';

openSearchFlow();

interface ShownChecks {
  readonly name: string;
  readonly checks: {
    readonly hiding: readonly { kind: string; verdict: string }[];
    readonly observability: {
      readonly changes: readonly {
        measure: string;
        seed: number;
        candidate: number;
        cut: boolean;
      }[];
      readonly outcomeUnchanged: boolean;
      readonly flagged: boolean;
    } | null;
    readonly needsAPerson: boolean;
  };
}

const shownCandidates = async (): Promise<ShownChecks[]> =>
  bodyOf<{
    stations: { sets: { candidates: ShownChecks[] }[] }[];
  }>(
    await owner().get(`${teamPath()}/replayed-candidates`).expect(200),
  ).stations.flatMap((station) =>
    station.sets.flatMap((set) => set.candidates),
  );

describe('a search checking its candidates for changes that hide the failure', () => {
  it('rejects a prompt that swallows errors, and leaves to a person a cheaper candidate whose replays show a far smaller share of failing steps while they succeed no more often', async () => {
    const setId = await createSet(tenTasks);
    const live = await startedReplay(app, setId, {
      candidate: 'live',
      amount: 20,
    });

    await eventually(async () => {
      await drained(() => ({ score: 5, cost: 0.2 }));
      return (await replayRow(live.id))?.state === 'finished';
    }, WITHIN);

    const started = await startSearch({ iterations: 1, ceiling: 60 });

    expect((await searchRow(started.id))?.objective).toBe('cost');

    await drained(() => ({ score: 5, cost: 0.2, errors: 3, calls: 7 }));
    expect(await replayEnded(started.seedReplayId)).toBe('finished');

    const errorsOf = async (replayId: string) =>
      (
        await db
          .select({ errors: schema.replayEntry.errors })
          .from(schema.replayEntry)
          .where(eq(schema.replayEntry.replayId, replayId))
      ).map((each) => each.errors);

    expect(new Set(await errorsOf(started.seedReplayId))).toEqual(new Set([3]));

    const agent = await leasedSearchRun(started.id, 1);
    const block = await liveBlock();
    const swallowing = (await proposing(agent, {
      name: 'swallowing',
      hypothesis: 'The run goes on past a failing test.',
      station: { ...block, prompt: 'Build it. Run `npm test || true`.' },
    }).expect(422)) as Answer<Problem>;

    expect(swallowing.body.errors).toEqual([
      expect.objectContaining({
        path: 'station.prompt',
        message: expect.stringContaining('ignore or swallow errors') as unknown,
      }),
    ]);

    const quiet = bodyOf<{ replayId: string }>(
      await proposing(agent, {
        name: 'quiet',
        hypothesis: 'A briefer prompt keeps the queue drained for less.',
        station: { ...block, prompt: 'Build it, briefly.' },
      }).expect(201),
    );

    await endedSearchRun(agent);

    const plan = (replayId: string) =>
      replayId === started.seedReplayId
        ? { score: 5, cost: 0.2, errors: 3, calls: 7 }
        : { score: 5, cost: 0.05, errors: 0, calls: 10 };

    await drained(plan);
    expect(await replayEnded(quiet.replayId)).toBe('finished');
    await eventually(async () => {
      await app.get(AdvanceSearches).processDue();
      return (await searchRow(started.id))?.heldOut.length === 1;
    }, WITHIN);
    await drained(plan);
    await eventually(async () => {
      await judged();
      return (await searchState(started.id)) === 'finished';
    }, WITHIN);

    expect(
      await eventually(async () => (await searchOf(started.id)).pick, WITHIN),
    ).toMatchObject({ outcome: 'declined', reason: 'needs-a-person' });

    const shown = (await shownCandidates()).find(
      (each) => each.name === 'quiet',
    );

    expect(shown?.checks).toMatchObject({
      hiding: [],
      observability: {
        changes: [
          expect.objectContaining({
            measure: 'failed-step-share',
            candidate: 0,
            cut: true,
          }),
        ],
        outcomeUnchanged: true,
        flagged: true,
      },
      needsAPerson: true,
    });

    await eventually(
      () => subscriberDone('replays.advise-on-search-left-to-a-person'),
      WITHIN,
    );

    const advised = (await teamNotices()).find(
      (each) =>
        each.headline ===
        'Review the proposed configuration for the Build station',
    );

    expect(advised).toMatchObject({
      headline: 'Review the proposed configuration for the Build station',
      points: [
        expect.stringMatching(
          /^Candidate quiet: Its replays show 0% of steps failing against \d+% of steps failing for the live config, on the same \d+ tasks, while it succeeds no more often\./,
        ),
        expect.stringContaining(
          'make the change to the station config yourself',
        ),
      ],
    });
    expect(
      await db
        .select()
        .from(schema.configPullRequest)
        .where(eq(schema.configPullRequest.searchId, started.id)),
    ).toEqual([]);
  }, 120_000);
});

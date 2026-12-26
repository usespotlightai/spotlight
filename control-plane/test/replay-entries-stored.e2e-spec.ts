import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { QUIET } from '@replays/application/services/replays.fake-spec';
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import {
  aReplay,
  BY,
  candidateOf,
  CONCLUDING_VERDICT,
  endOf,
  FINGERPRINT,
  JUDGE,
  later,
  measuresOf,
  NOW,
  premeteredMeasuresOf,
} from '@replays/domain/replays.fake-spec';
import {
  ChangeChecks,
  type StackState,
} from '@replays/domain/value-objects/change-checks.vo';
import { ModelSpent } from '@replays/domain/value-objects/model-spent.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import type { RunEnd } from '@replays/domain/value-objects/run-end.vo';
import { outcomeFrom } from '@replays/infrastructure/persistence/drizzle/mappers/replay-outcome.mapper';
import { DrizzleReplayOutcomes } from '@replays/infrastructure/persistence/drizzle/projections/replay-outcomes.projection';
import { DrizzleReplayRepository } from '@replays/infrastructure/persistence/drizzle/repositories/replay.repository';
import { replayOutcome } from '@replays/infrastructure/persistence/drizzle/schemas/replays.schema';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';

let database: TestDatabase;
let replays: DrizzleReplayRepository;

beforeAll(async () => {
  database = await openDatabase('replay_entries_stored');

  const context = new DrizzleContext(database.db);

  replays = new DrizzleReplayRepository(
    context,
    { dispatch: async () => {} },
    new DrizzleReplayOutcomes(context),
    QUIET,
  );
});

afterAll(async () => {
  await database.close();
});

type Told = (replay: Replay, run: RunId) => Replay;

const nothing: Told = (replay) => replay;

const ended =
  (end: RunEnd): Told =>
  (replay, run) =>
    replay.recordRunEnd(run, end);

const measured =
  (measures: ReturnType<typeof measuresOf>): Told =>
  (replay, run) =>
    replay.measure(run, measures, later(61_000));

const reviewed =
  (states: readonly [StackState, string | null][], generation: number | null) =>
  (replay: Replay, run: RunId): Replay =>
    replay.recordReview(
      run,
      ChangeChecks.of(
        states.map(([state, skip], at) => ({
          repository: `repository_${at}`,
          state,
          skip,
          failedAt: state === 'failed' ? ['npm test'] : [],
          spent: ModelSpent.of([], 0),
        })),
      ),
      generation === null
        ? null
        : ModelSpent.of([Money.of(generation, 'USD')], 1),
      later(62_000),
    );

const ENDS: readonly Told[] = [
  nothing,
  ended(endOf('completed')),
  ended(endOf('completed', { asked: true })),
  ended(endOf('failed')),
  ended(endOf('failed', { failure: 'runner-lost' })),
  ended(endOf('cancelled', { stopped: true })),
];

const MEASURES: readonly Told[] = [
  nothing,
  measured(measuresOf(0.123456)),
  measured(measuresOf(null, 60_000, 10, 'USD', 0)),
  measured(premeteredMeasuresOf(1)),
];

const REVIEWS: readonly Told[] = [
  nothing,
  reviewed([], null),
  reviewed([['generating', null]], null),
  reviewed([['checking', null]], 0.01),
  reviewed([['passed', null]], 0.01),
  reviewed(
    [
      ['failed', null],
      ['passed', null],
    ],
    0.02,
  ),
  reviewed([['skipped', 'queue-timeout']], null),
  reviewed([['skipped', 'setup-failed']], null),
  reviewed([['not-generated', null]], null),
  reviewed([['unchecked', null]], null),
];

const JUDGINGS: readonly Told[] = [
  nothing,
  (replay, run) => replay.recordVerdict(run, CONCLUDING_VERDICT, later(63_000)),
  (replay, run) =>
    replay.recordJudgingFailure(run, 'ungrounded', later(63_000), BY),
];

const STORIES: readonly (readonly Told[])[] = ENDS.flatMap((end) =>
  MEASURES.flatMap((measure) =>
    REVIEWS.flatMap((review) =>
      JUDGINGS.map((judging) => [end, measure, review, judging]),
    ),
  ),
);

const AT_ONCE = 30;

const chunks = <T>(items: readonly T[]): (readonly T[])[] =>
  Array.from({ length: Math.ceil(items.length / AT_ONCE) }, (_, at) =>
    items.slice(at * AT_ONCE, (at + 1) * AT_ONCE),
  );

describe('a replayed run, stored and read back', () => {
  it('reads the same whatever is known of it', async () => {
    let read = 0;

    for (const [at, stories] of chunks(STORIES).entries()) {
      const id = `replay_${at}`;
      const runs = stories.map((_, place) => RunId.of(`${id}_run_${place}`));
      const taken = runs.values();
      const started = aReplay({
        id,
        count: stories.length,
        ceiling: 1_000,
        candidate: candidateOf(
          'searched',
          `candidate_${at}`,
          JUDGE,
          at % 2 === 0 ? 'npm test' : null,
        ),
      }).reserving(
        stories.map((_, place) => at * AT_ONCE + place),
        () => present(taken.next().value),
        NOW,
      );
      const told = stories.reduce(
        (replay, story, place) => {
          const run = present(runs[place]);

          return story.reduce((so, tell) => tell(so, run), replay);
        },
        runs.reduce(
          (replay, run) => replay.confirm(run, FINGERPRINT, NOW),
          started,
        ),
      );

      await replays.add(started);
      await replays.save(told);

      const found = present(await replays.find(told.id));

      const [shown] = await database.db
        .select()
        .from(replayOutcome)
        .where(eq(replayOutcome.replayId, told.id.value));

      expect(found.outcome()).toEqual(told.outcome());
      expect(outcomeFrom(present(shown))).toEqual(told.outcome());
      expect(found.charged).toEqual(told.charged);
      expect(found.unpricedRuns).toBe(told.unpricedRuns);
      read += found.entries.length;
    }

    expect(read).toBe(STORIES.length);
  });
});

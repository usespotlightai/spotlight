import { randomUUID } from 'node:crypto';

import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { JudgingPrices } from '@replays/application/services/judging-prices.service';
import { aReplay } from '@replays/domain/replays.fake-spec';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { DrizzleReplayJudgeSpends } from '@replays/infrastructure/persistence/drizzle/ledgers/replay-judge-spends.ledger';
import { DrizzleSearchJudgeSpends } from '@replays/infrastructure/persistence/drizzle/ledgers/search-judge-spends.ledger';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';

let database: TestDatabase;
let context: DrizzleContext;

beforeAll(async () => {
  database = await openDatabase('judging_prices');
  context = new DrizzleContext(database.db);
}, 60_000);

afterAll(async () => {
  await database.close();
});

describe('the judging prices of a station', () => {
  it('reads a search’s and a calibration’s judge spends one after the other inside a transaction', async () => {
    const prices = new JudgingPrices(
      new DrizzleSearchJudgeSpends(context),
      new DrizzleReplayJudgeSpends(context),
      { roundOf: () => null },
    );
    const searched = aReplay({
      id: randomUUID(),
      searchId: SearchId.of(randomUUID()),
    });
    const calibrated = aReplay({ id: randomUUID() });

    // The one-query-per-client guard fails this test if the two reads overlap.
    await expect(
      context.inTransaction(() =>
        prices.perSessionOf(
          {
            live: [searched, calibrated],
            station: [searched, calibrated],
            judge: searched.rubricVersion,
            judgedBy: null,
          },
          'USD',
        ),
      ),
    ).resolves.toBeNull();
  });
});

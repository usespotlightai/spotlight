import { randomUUID } from 'node:crypto';

import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { LineSearchBudget } from '@replays/domain/aggregates/line-search-budget.aggregate';
import { NOW, STATION } from '@replays/domain/replays.fake-spec';
import { Money } from '@replays/domain/value-objects/money.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { DrizzleLineSearchBudgetRepository } from '@replays/infrastructure/persistence/drizzle/repositories/line-search-budget.repository';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';

let database: TestDatabase;
let context: DrizzleContext;
let budgets: DrizzleLineSearchBudgetRepository;

const usd = (amount: number) => Money.of(amount, 'USD');

const NOTHING = {
  searches: [],
  judged: new Map<string, Money>(),
  canaryExtra: usd(0),
  judgeProposals: usd(0),
  calibrationJudging: usd(0),
  secondJudgings: usd(0),
};

const CEILINGS = {
  search: usd(100),
  canary: usd(100),
  canaryMonth: 'sized' as const,
  sizedFrom: null,
};

beforeAll(async () => {
  database = await openDatabase('line_search_budget_repository');
  context = new DrizzleContext(database.db);
  budgets = new DrizzleLineSearchBudgetRepository(context, {
    dispatch: async () => {},
  });
}, 60_000);

afterAll(async () => {
  await database.close();
});

describe('a month of a line opened by two at once', () => {
  const committedOf = (budget: LineSearchBudget) =>
    budget.committedAt(NOTHING, NOW, 'USD').search;

  // Opens the month and commits 10 to it, saying what it found committed.
  const committing = (lineId: LineId) =>
    context.inTransaction(async () => {
      const budget = await budgets.opened(
        LineSearchBudget.open({ ...STATION, lineId, at: NOW }),
      );
      const found = committedOf(budget);

      await new Promise((resolve) => {
        setTimeout(resolve, 200);
      });
      await budgets.save(
        budget.admit(
          {
            searchId: SearchId.of(`search_${randomUUID()}`),
            ceiling: usd(10),
            pool: 'search',
            admittedAt: NOW,
          },
          STATION.stationId,
          CEILINGS,
          NOTHING,
        ),
      );

      return found;
    });

  it('gives it to one after the other, the first use of the month included, so the second sees what the first committed', async () => {
    const lineId = LineId.of(randomUUID());
    const found = await Promise.all([committing(lineId), committing(lineId)]);

    expect(
      found.map((each) => each.amount).sort((one, other) => one - other),
    ).toEqual([0, 10]);
    expect(await committing(lineId)).toEqual(usd(20));
  });
});

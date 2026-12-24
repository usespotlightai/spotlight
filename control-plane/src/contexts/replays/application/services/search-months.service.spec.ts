import { InMemoryReplays } from '@replays/application/services/replays.fake-spec';
import {
  ADMISSION_LEASE_MS,
  LineSearchBudget,
} from '@replays/domain/aggregates/line-search-budget.aggregate';
import { later, NOW, STATION } from '@replays/domain/replays.fake-spec';
import { monthCeilingsOf } from '@replays/domain/services/search-month';
import { monthStartOf } from '@replays/domain/services/search-schedule';
import { Money } from '@replays/domain/value-objects/money.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { SearchPolicy } from '@replays/domain/value-objects/search-policy.vo';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { describe, expect, it } from 'vitest';

const usd = (amount: number) => Money.of(amount, 'USD');

const POLICY = SearchPolicy.of({
  enabled: true,
  monthlyCeiling: 50,
  currency: 'USD',
  ceiling: 10,
  periodMilliseconds: 1_000,
  onAlert: true,
  cooldownMilliseconds: 1_000,
  agent: null,
  iterations: 2,
  repeats: null,
  objective: null,
  requestsPerDay: 3,
});

describe('SearchMonths', () => {
  it('holds the ceiling of a search admitted but not started yet, for whoever asks what the month has left, until its lease ends', async () => {
    const memory = new InMemoryReplays();
    const months = memory.months();
    const nothing = await months.spendingOf(STATION.lineId, NOW, 'USD');

    await memory.budgetRepository.add(
      LineSearchBudget.open({ ...STATION, at: NOW }).admit(
        {
          searchId: SearchId.of('search_admitted'),
          ceiling: usd(30),
          pool: 'search',
          admittedAt: NOW,
        },
        STATION.stationId,
        monthCeilingsOf(POLICY, usd(0)),
        nothing,
      ),
    );

    const at = async (when: Date) =>
      (await months.of(STATION.lineId, POLICY, when)).tally;

    expect(await at(NOW)).toEqual({ search: usd(30), canary: usd(0) });
    expect(await at(later(ADMISSION_LEASE_MS))).toEqual({
      search: usd(0),
      canary: usd(0),
    });
  });

  it('opens the month it locks when nothing did before, and keeps what was admitted when something did', async () => {
    const memory = new InMemoryReplays();
    const months = memory.months();
    const ceilings = monthCeilingsOf(POLICY, usd(0));
    const locked = async () =>
      (await months.locked(STATION, ceilings, NOW)).tally.search;

    expect(await locked()).toEqual(usd(0));

    const month = present(
      await memory.budgetRepository.of(STATION.lineId, monthStartOf(NOW)),
    );

    await memory.budgetRepository.save(
      month.admit(
        {
          searchId: SearchId.of('search_admitted'),
          ceiling: usd(30),
          pool: 'search',
          admittedAt: NOW,
        },
        STATION.stationId,
        ceilings,
        await months.spendingOf(STATION.lineId, NOW, 'USD'),
      ),
    );

    expect(await locked()).toEqual(usd(30));
  });
});

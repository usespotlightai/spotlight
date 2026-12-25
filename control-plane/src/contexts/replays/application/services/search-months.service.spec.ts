import {
  changeJudgingRequestsFor,
  InMemoryChangeJudgings,
  judgedOnce,
} from '@replays/application/services/judgings.fake-spec';
import { InMemoryReplays } from '@replays/application/services/replays.fake-spec';
import {
  ADMISSION_LEASE_MS,
  LineSearchBudget,
} from '@replays/domain/aggregates/line-search-budget.aggregate';
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import { JUDGE, later, NOW, STATION } from '@replays/domain/replays.fake-spec';
import { monthCeilingsOf } from '@replays/domain/services/search-month';
import { monthStartOf } from '@replays/domain/services/search-schedule';
import { Money } from '@replays/domain/value-objects/money.vo';
import { SearchBudget } from '@replays/domain/value-objects/search-budget.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { SearchPolicy } from '@replays/domain/value-objects/search-policy.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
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

    await memory.budgetRepository.opened(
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

    expect(month.workspaceId).toEqual(STATION.workspaceId);
    expect(month.teamId).toEqual(STATION.teamId);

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

  describe('second judgings whose verdicts are out', () => {
    const DAY = 24 * 60 * 60_000;

    // One run of each replay is judged a second time, asked for at NOW.
    const asking = async (replays: ReadonlyMap<string, string | null>) => {
      const memory = new InMemoryReplays();
      const judgings = new InMemoryChangeJudgings({
        ranAs: async (run) => {
          const search = replays.get(run.value);

          return search === undefined
            ? null
            : partial<Replay>({
                station: STATION,
                searchId: search === null ? null : SearchId.of(search),
              });
        },
      });

      memory.judgings = judgings;
      for (const each of replays.keys()) {
        const run = RunId.of(each);

        await judgedOnce(judgings, {
          run,
          workspaceId: STATION.workspaceId,
          teamId: STATION.teamId,
          criteria: JUDGE,
        });
        await changeJudgingRequestsFor(judgings).requeue(run);
      }

      return memory;
    };

    const heldAt = async (memory: InMemoryReplays, at: Date) =>
      (await memory.months().of(STATION.lineId, POLICY, at)).tally.search;

    it('hold their estimate for two days at most', async () => {
      const memory = await asking(
        new Map([
          ['run_1', null],
          ['run_2', null],
        ]),
      );

      expect(await heldAt(memory, NOW)).toEqual(usd(0.3));
      expect(await heldAt(memory, later(2 * DAY - 1))).toEqual(usd(0.3));
      expect(await heldAt(memory, later(2 * DAY))).toEqual(usd(0));
      expect(
        (await memory.months().of(STATION.lineId, POLICY, NOW)).onceJudged
          .search,
      ).toEqual(usd(0));
    });

    it('are paid for by the search their replay is part of while it holds its station', async () => {
      const memory = await asking(new Map([['run_1', 'search_1']]));
      const searchThat = (holdsStation: boolean) =>
        memory.searches.set(
          'search_1',
          partial<Search>({
            id: SearchId.of('search_1'),
            station: STATION,
            startedAt: NOW,
            holdsStation,
            spent: usd(1),
            budget: SearchBudget.of({
              iterations: 1,
              perIteration: 1,
              ceiling: usd(10),
            }),
            spendPool: 'search',
          }),
        );

      searchThat(true);
      expect(await heldAt(memory, NOW)).toEqual(usd(10));
      searchThat(false);
      expect(await heldAt(memory, NOW)).toEqual(usd(1.15));
    });
  });
});

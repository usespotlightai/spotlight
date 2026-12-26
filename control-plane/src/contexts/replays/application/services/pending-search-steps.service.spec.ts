import {
  FakeSuppliers,
  InMemoryReplays,
  stepsFor,
} from '@replays/application/services/replays.fake-spec';
import { LineSearchBudget } from '@replays/domain/aggregates/line-search-budget.aggregate';
import {
  PENDING_STEP_LEASE_MS,
  StationSearchSchedule,
} from '@replays/domain/aggregates/station-search-schedule.aggregate';
import {
  aSearch,
  candidateOf,
  NOW,
  SEARCH_ID,
  STATION,
} from '@replays/domain/replays.fake-spec';
import { monthCeilingsOf } from '@replays/domain/services/search-month';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { SearchPolicy } from '@replays/domain/value-objects/search-policy.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { beforeEach, describe, expect, it } from 'vitest';

const DAY = 24 * 60 * 60 * 1000;
const ABANDONED = SearchId.of('search_abandoned');

let memory: InMemoryReplays;
let now: Date;

const clock: ClockPort = { now: () => now, sleep: async () => {} };

const schedule = (): StationSearchSchedule => {
  const found = memory.schedules.get(STATION.stationId.value);

  if (!found) {
    throw new Error('the station has no search schedule');
  }

  return found;
};

const POLICY = SearchPolicy.of({
  enabled: true,
  monthlyCeiling: 50,
  currency: 'USD',
  ceiling: 10,
  periodMilliseconds: 7 * DAY,
  onAlert: true,
  cooldownMilliseconds: 3 * DAY,
  agent: null,
  iterations: 2,
  repeats: null,
  objective: null,
  requestsPerDay: 3,
});

const startedAt = (
  searchId: SearchId,
  at: Date,
  request: CandidateId | null = null,
) =>
  schedule().started({
    searchId,
    request,
    candidates: [CandidateId.of(`live_of_${searchId.value}`)],
    searched: [TaskId.of('task_a')],
    inSet: [TaskId.of('task_a')],
    at,
    cooldownMilliseconds: 3 * DAY,
    requestsPerDay: 3,
  });

beforeEach(async () => {
  memory = new InMemoryReplays();
  now = NOW;
  await memory.scheduleRepository.add(
    StationSearchSchedule.create({
      station: STATION,
      setId: ReplaySetId.of('set_1'),
      at: NOW,
    }),
  );
});

describe('PendingSearchSteps', () => {
  it('undoes a search start whose search never came, once its lease ends: candidates, schedule and admission', async () => {
    await memory.candidateRepository.add(
      candidateOf('live', `live_of_${ABANDONED.value}`),
    );
    await memory.scheduleRepository.save(startedAt(ABANDONED, NOW));
    await memory.budgetRepository.opened(
      LineSearchBudget.open({
        lineId: STATION.lineId,
        workspaceId: STATION.workspaceId,
        teamId: STATION.teamId,
        at: NOW,
      }).admit(
        {
          searchId: ABANDONED,
          ceiling: Money.of(10, 'USD'),
          pool: 'search',
          admittedAt: NOW,
        },
        STATION.stationId,
        monthCeilingsOf(POLICY, Money.none('USD')),
        {
          searches: [],
          judged: new Map(),
          canaryExtra: Money.none('USD'),
          judgeProposals: Money.none('USD'),
          calibrationJudging: Money.none('USD'),
          secondJudgings: Money.none('USD'),
        },
      ),
    );

    now = new Date(NOW.getTime() + PENDING_STEP_LEASE_MS - 1);
    await stepsFor(memory, new FakeSuppliers(), clock).processDue();

    expect(schedule().pendingSteps).toHaveLength(1);

    now = new Date(NOW.getTime() + PENDING_STEP_LEASE_MS);
    await stepsFor(memory, new FakeSuppliers(), clock).processDue();

    expect(schedule()).toMatchObject({
      pendingSteps: [],
      lastStartedAt: null,
      searchedTasks: [],
      stepsPendingSince: null,
    });
    expect(memory.candidates.size).toBe(0);
    expect([...memory.budgets.values()][0]?.admits(ABANDONED)).toBe(false);
  });

  it('confirms a search start whose search exists', async () => {
    await memory.searchRepository.add(aSearch());
    await memory.scheduleRepository.save(startedAt(SEARCH_ID, NOW));

    now = new Date(NOW.getTime() + PENDING_STEP_LEASE_MS);
    await stepsFor(memory, new FakeSuppliers(), clock).processDue();

    expect(schedule().pendingSteps).toEqual([]);
    expect(schedule().lastStartedAt).toEqual(NOW);
  });

  it('leaves a start whose lease still runs alone, its money and candidate with it, while it settles an older one', async () => {
    const fresh = new Date(NOW.getTime() + 1);
    const starting = SearchId.of('search_starting');
    const candidate = `live_of_${starting.value}`;

    await memory.candidateRepository.add(candidateOf('live', candidate));
    await memory.scheduleRepository.save(startedAt(ABANDONED, NOW));
    await memory.scheduleRepository.save(
      startedAt(starting, fresh, CandidateId.of('candidate_asked')),
    );

    now = new Date(NOW.getTime() + PENDING_STEP_LEASE_MS);
    await stepsFor(memory, new FakeSuppliers(), clock).processDue();

    expect(schedule().pendingSteps.map((each) => each.searchId.value)).toEqual([
      starting.value,
    ]);
    expect(memory.candidates.has(candidate)).toBe(true);
  });

  it('withdraws the request that joined a search deleted meanwhile, so it takes none of the day’s', async () => {
    await memory.scheduleRepository.save(
      schedule().requested({
        searchId: SEARCH_ID,
        request: CandidateId.of('candidate_asked'),
        at: NOW,
        requestsPerDay: 3,
        ofSearch: () => false,
      }),
    );

    now = new Date(NOW.getTime() + PENDING_STEP_LEASE_MS);
    await stepsFor(memory, new FakeSuppliers(), clock).processDue();

    expect(schedule().pendingSteps).toEqual([]);
    expect(schedule().requests?.counted ?? []).toEqual([]);
  });

  it('confirms a join the search holds, and withdraws the request of one it does not', async () => {
    await memory.searchRepository.add(aSearch({ requestedBy: 'user_1' }));
    await memory.candidateRepository.add(candidateOf('searched', 'lost'));
    await memory.scheduleRepository.save(
      schedule()
        .requested({
          searchId: SEARCH_ID,
          request: CandidateId.of('candidate_asked'),
          at: NOW,
          requestsPerDay: 3,
          ofSearch: () => false,
        })
        .requested({
          searchId: SEARCH_ID,
          request: CandidateId.of('lost'),
          at: NOW,
          requestsPerDay: 3,
          ofSearch: () => false,
        }),
    );

    now = new Date(NOW.getTime() + PENDING_STEP_LEASE_MS);
    await stepsFor(memory, new FakeSuppliers(), clock).processDue();

    expect(schedule().pendingSteps).toEqual([]);
    expect(schedule().requests?.counted).toEqual([
      CandidateId.of('candidate_asked'),
    ]);
    expect(memory.candidates.has('lost')).toBe(false);
  });
});

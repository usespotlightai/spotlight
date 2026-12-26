// The month of a line holds what its searches may still spend, so the next one is let in only on what is truly left.
//
//   a runs past its part, b and c ask       // → a still holds its whole ceiling: b is let in, c is not
//   a is let in and never starts, b asks    // → a holds its ceiling until its lease ends
//   a reading is judged twice, b asks       // → its verdicts to come are held, and b may try again soon
import type { ChangeJudgePort } from '@replays/application/ports/change-judge.port';
import type { PairJudgePort } from '@replays/application/ports/pair-judge.port';
import {
  InMemoryChangeJudgings,
  judgedOnce,
} from '@replays/application/services/judgings.fake-spec';
import { RecordJudgeSpend } from '@replays/application/services/record-judge-spend.service';
import {
  FakeSuppliers,
  InMemoryReplays,
  stepsFor,
  TRANSACTION,
} from '@replays/application/services/replays.fake-spec';
import { RequestChangeJudging } from '@replays/application/services/request-change-judging.service';
import { LineSearchBudget } from '@replays/domain/aggregates/line-search-budget.aggregate';
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import { MonthlyCeilingReachedError } from '@replays/domain/exceptions/monthly-ceiling-reached.error';
import { JUDGE, STATION } from '@replays/domain/replays.fake-spec';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import { ChangeJudgingRound } from '@replays/domain/value-objects/change-judging-round.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { SearchBudget } from '@replays/domain/value-objects/search-budget.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { SearchPolicy } from '@replays/domain/value-objects/search-policy.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

const SEARCHING = [
  'another search asks',
  'the oldest let in starts',
  'the oldest let in is given up',
  'the newest running spends 7 on runs',
  'judging the newest running costs 5',
  'the last judging is reported again',
  'the oldest running ends',
  'a quarter of an hour passes',
  'the month turns',
  'the ceiling is raised',
  'the ceiling is lowered',
] as const;

const JUDGING_TWICE = [
  'another search asks',
  'the oldest let in starts',
  'a calibration is judged twice',
  'the newest running is judged twice',
  'the oldest verdicts come in',
  'the oldest running ends',
  'a day passes',
] as const;

type Event = (typeof SEARCHING | typeof JUDGING_TWICE)[number];

// One search was let in and runs.
const BEFORE: readonly Event[] = [
  'another search asks',
  'the oldest let in starts',
];

// Each search may spend 10, of which 4 are kept for judging its runs.
const CEILING = 10;
const KEPT = 4;

// A second judging is asked for on 20 runs, 0.15 each, and costs 2 in the end.
const RUNS = 20;
const HELD = 3;
const COST = 2;

const MONTH = { lowered: 10, written: 20, raised: 30 } as const;

const MINUTE = 60_000;

const DAY = 24 * 60 * MINUTE;

const START = Date.UTC(2026, 9, 31, 20);

const NEXT_MONTH = Date.UTC(2026, 10, 1);

interface Told {
  readonly at: number;
  state: 'let in' | 'running' | 'ended';
  runs: number;
  judging: number;
}

// What the runs of a calibration, or of a search's replay, are judged a second time for.
interface ToldAgain {
  readonly at: number;
  readonly of: Told | null;
  out: boolean;
}

interface After {
  // Whether the search that asked was let in; null where none asked.
  readonly letIn: boolean | null;
  // Whether one kept out would fit once the verdicts under way are in; null where none was kept out.
  readonly soon: boolean | null;
  readonly committed: number;
}

const usd = (amount: number): Money => Money.of(amount, 'USD');

const policyOf = (monthlyCeiling: number): SearchPolicy =>
  SearchPolicy.of({
    enabled: true,
    monthlyCeiling,
    currency: 'USD',
    ceiling: CEILING,
    periodMilliseconds: 1_000,
    onAlert: true,
    cooldownMilliseconds: 1_000,
    agent: null,
    iterations: 1,
    repeats: null,
    objective: null,
    requestsPerDay: 3,
  });

const BUDGET = SearchBudget.of({
  iterations: 1,
  perIteration: 1,
  ceiling: usd(CEILING),
  judgingPart: usd(KEPT),
});

const HISTORIES = [
  ...sequences(SEARCHING, 4).filter(
    (each) =>
      each.length > 0 &&
      each.filter((event) => event === 'the month turns').length < 2,
  ),
  ...sequences(JUDGING_TWICE, 4).filter((each) =>
    each.some((event) => event.endsWith('is judged twice')),
  ),
].map((each): readonly Event[] => [...BEFORE, ...each]);

const KEPT_OUT_BY_A_JUDGING: readonly Event[] = [
  ...BEFORE,
  'a calibration is judged twice',
  'another search asks',
];

const isKeptOutByAJudging = (history: readonly Event[]): boolean =>
  history.join() === KEPT_OUT_BY_A_JUDGING.join();

// What is told after each event of that history: the judging holds 3 on top of the running search's 10, and the search kept out would fit without it.
const toldThen = (held: number, soon: boolean): ReturnType<typeof saying> =>
  saying('after each', [
    { letIn: true, soon: null, committed: CEILING },
    { letIn: null, soon: null, committed: CEILING },
    { letIn: null, soon: null, committed: CEILING + held },
    { letIn: false, soon, committed: CEILING + held },
  ]);

oracleProperty({
  id: 'search-month-commitments',
  law: {
    statement:
      'A search is let in only when its ceiling fits what is left of its line’s month. The month counts the searches let in or started in it. One let in but not started holds its ceiling for a quarter of an hour, unless it is given up before. A running one holds its whole ceiling, and more once judging it costs more than was kept for that, or once it spent more in all. An ended one counts what it spent on runs and on judging. A judging reported twice counts once. Judging runs a second time holds 0.15 a run from when it is asked for until its verdicts are in, for two days at most, on top of what is spent; for the runs of a running search, that search’s own ceiling holds it. A search kept out is told whether it would fit without what second judgings hold. What anyone reads as committed is the same figure, whatever the order, also after the ceiling was raised or lowered and after the month turned.',
    authority:
      "search-month.ts, above committedBy: 'A search holding its station holds its whole ceiling, which pays for its runs and judging them (R10-21), until it spends past it; judging past what the ceiling kept for it adds on. Otherwise it counts what it spent, held and judged.' line-search-budget.aggregate.ts, at admit: 'Admits a search whose ceiling fits what is left of its pool this month, counting admitted searches not started yet at their ceilings.' line-search-budget.aggregate.spec.ts: 'counts an admission whose search has not started yet while its lease runs' and 'drops an admission whose search never started once its lease ends'. search-month.ts, at secondJudgings: 'What judging the runs of its stations' replays a second time holds while the verdicts are out, on top of what it spent.' search-month.ts, at isPaidByItsSearch: 'A search holding its station pays for them from the ceiling it holds, as committedBy counts it.' judge-marks.ts: 'Judge sessions whose verdicts have not all come back by then are no longer waited for.' record-judge-spend.service.ts: 'so that its ceiling and its line's month see each once'.",
    limits:
      'One line with a written ceiling, one currency and the search pool only, with searches that all have the same ceiling. No canary or judge proposal spends beside them, a calibration only by being judged twice, and no search waits for gate tasks. Second judgings are followed only beside searches that start and end, and all verdicts of one come in together, at the same moment as what they cost: between a verdict and its cost the month may count neither. The searches are stand-ins that say what they spent; the steps of an admission are those of StartSearch, one at a time, so two at the very same moment are left to the lock of the database.',
  },
  owns: [
    'src/contexts/replays/domain/aggregates/line-search-budget.aggregate.ts#LineSearchBudget.admit',
    'src/contexts/replays/domain/aggregates/line-search-budget.aggregate.ts#LineSearchBudget.committedAt',
    'src/contexts/replays/domain/aggregates/line-search-budget.aggregate.ts#LineSearchBudget.withdrawn',
    'src/contexts/replays/domain/services/search-month.ts#monthTallyOf',
    'src/contexts/replays/domain/services/search-month.ts#fitsMonth',
    'src/contexts/replays/application/services/search-months.service.ts#SearchMonths.of',
    'src/contexts/replays/application/services/search-months.service.ts#SearchMonths.spendingOf',
    'src/contexts/replays/domain/services/search-month.ts#monthSpendingOf',
    'src/contexts/replays/application/services/record-judge-spend.service.ts#RecordJudgeSpend.spent',
    'src/contexts/replays/application/services/pending-search-steps.service.ts#PendingSearchSteps.admissionWithdrawn',
  ],
  histories: HISTORIES,
  label: (history) => history.slice(BEFORE.length).join(', then '),
  model: (history): readonly After[] => {
    const searches: Told[] = [];
    const again: ToldAgain[] = [];
    const calibrations: number[] = [];
    let now = START;
    let ceiling: number = MONTH.written;

    const held = (): number =>
      again.filter(
        (each) =>
          each.out && now < each.at + 2 * DAY && each.of?.state !== 'running',
      ).length * HELD;

    const thisMonth = (at: number): boolean =>
      at >= NEXT_MONTH === now >= NEXT_MONTH;

    const committed = (): number =>
      held() +
      calibrations.filter(thisMonth).length * COST +
      searches
        .filter((each) => thisMonth(each.at))
        .map((each) => {
          const spent = each.runs + each.judging;

          if (each.state === 'let in') {
            return now < each.at + 15 * MINUTE ? CEILING : 0;
          }

          return each.state === 'ended'
            ? spent
            : Math.max(spent, CEILING + Math.max(0, each.judging - KEPT));
        })
        .reduce((sum, each) => sum + each, 0);

    return history.map((event) => {
      const waiting = searches.find((each) => each.state === 'let in');
      const running = searches.filter((each) => each.state === 'running');
      const newest = running.slice(-1);
      let letIn: boolean | null = null;
      let soon: boolean | null = null;

      switch (event) {
        case 'another search asks':
          soon = committed() - held() + CEILING <= ceiling;
          letIn = committed() + CEILING <= ceiling;
          if (letIn) {
            soon = null;
            searches.push({ at: now, state: 'let in', runs: 0, judging: 0 });
          }
          break;
        case 'the oldest let in starts':
          if (waiting) {
            waiting.state = 'running';
          }
          break;
        case 'the oldest let in is given up':
          if (waiting) {
            searches.splice(searches.indexOf(waiting), 1);
          }
          break;
        case 'the newest running spends 7 on runs':
          for (const each of newest) {
            each.runs += 7;
          }
          break;
        case 'judging the newest running costs 5':
          for (const each of newest) {
            each.judging += 5;
          }
          break;
        case 'the oldest running ends':
          for (const each of running.slice(0, 1)) {
            each.state = 'ended';
          }
          break;
        case 'a quarter of an hour passes':
          now += 15 * MINUTE;
          break;
        case 'the month turns':
          now = NEXT_MONTH + MINUTE;
          break;
        case 'the ceiling is raised':
          ceiling = MONTH.raised;
          break;
        case 'the ceiling is lowered':
          ceiling = MONTH.lowered;
          break;
        case 'the last judging is reported again':
          break;
        case 'a calibration is judged twice':
          again.push({ at: now, of: null, out: true });
          break;
        case 'the newest running is judged twice':
          for (const each of newest) {
            again.push({ at: now, of: each, out: true });
          }
          break;
        case 'the oldest verdicts come in':
          for (const each of again.filter(({ out }) => out).slice(0, 1)) {
            each.out = false;
            if (each.of) {
              each.of.judging += COST;
            } else {
              calibrations.push(now);
            }
          }
          break;
        case 'a day passes':
          now += DAY;
          break;
      }

      return { letIn, soon, committed: committed() };
    });
  },
  driver: noting(async (history: readonly Event[], observe) => {
    const memory = new InMemoryReplays();
    const months = memory.months();
    const replays = new Map<string, Replay>();
    const ranAs = async (run: RunId): Promise<Replay | null> =>
      replays.get(run.value.split('#')[0] ?? '') ?? null;
    const judgings = new InMemoryChangeJudgings({ ranAs });
    const out: string[] = [];
    const { lineId, stationId } = STATION;
    const waiting: { readonly id: SearchId; readonly at: Date }[] = [];
    const running: SearchId[] = [];
    const after: After[] = [];
    const reports: { readonly run: string; readonly search: SearchId }[] = [];
    let now = new Date(START);
    let policy = policyOf(MONTH.written);
    let asked = 0;

    const clock = { now: () => now, sleep: async () => {} };
    const requests = new RequestChangeJudging(judgings, TRANSACTION, clock);
    const steps = stepsFor(memory, new FakeSuppliers(), clock);
    const recording = new RecordJudgeSpend(
      partial<ChangeJudgePort>({
        roundOf: (session) =>
          ChangeJudgingRound.of({
            runId: RunId.of(session.key),
            judging: 1,
            attempt: 1,
          }),
      }),
      partial<PairJudgePort>({}),
      partial<ReplayRepository>({
        ranAs: async (run) => {
          const report = reports.find((each) => each.run === run.value);

          return report
            ? partial<Replay>({ searchId: report.search })
            : ranAs(run);
        },
      }),
      memory.judgeSpendRepository,
      clock,
      memory.proposalRepository,
      memory.proposalSpendRepository,
      memory.replaySpendRepository,
      { newestOf: async () => null },
    );

    memory.judgings = judgings;

    // A replay whose runs were judged once is judged a second time.
    const judgedTwice = async (searchId: SearchId | null): Promise<void> => {
      const id = `replay_${replays.size}`;
      const replay = partial<Replay>({
        id: ReplayId.of(id),
        station: STATION,
        searchId,
        spendsOwnCeiling: searchId === null,
        liveCandidate: true,
        baseline: false,
      });

      replays.set(id, replay);
      memory.replays.set(id, replay);
      out.push(id);
      for (let at = 0; at < RUNS; at += 1) {
        const run = RunId.of(`${id}#${at}`);

        await judgedOnce(judgings, {
          run,
          workspaceId: STATION.workspaceId,
          teamId: STATION.teamId,
          criteria: JUDGE,
        });
        await requests.requeue(run, 'judge_1');
      }
    };

    const verdictsIn = async (): Promise<void> => {
      const id = out.shift();

      if (id === undefined) {
        return;
      }
      for (let at = 0; at < RUNS; at += 1) {
        const judging = await judgings.of(RunId.of(`${id}#${at}`), 2);

        if (judging) {
          await judgings.save(
            judging.leaseJob(now).recordJudgment(
              {
                judged: true,
                claimResults: JUDGE.claims.map(() => true),
                inapplicable: [],
                reasons: [],
                guidance: null,
                reference: true,
                question: 'change',
                model: 'judge/model',
              },
              now,
            ),
          );
        }
      }
      await recording.spent({
        workspaceId: STATION.workspaceId.value,
        purpose: 'replays.change-judge',
        key: `${id}#0`,
        amount: COST,
        currency: 'USD',
      });
    };

    const keep = (
      id: SearchId,
      startedAt: Date,
      holdsStation: boolean,
      spent: Money,
    ): void => {
      memory.searches.set(
        id.value,
        partial<Search>({
          id,
          station: STATION,
          startedAt,
          holdsStation,
          spent,
          held: usd(0),
          budget: BUDGET,
          spendPool: 'search',
        }),
      );
    };

    const changed = (
      id: SearchId,
      change: (search: Search) => {
        readonly holds: boolean;
        readonly spent: Money;
      },
    ): void => {
      const search = memory.searches.get(id.value);

      if (search) {
        const { holds, spent } = change(search);

        keep(search.id, search.startedAt, holds, spent);
      }
    };

    // Null once let in, else whether it would fit without what second judgings hold.
    const asks = async (): Promise<boolean | null> => {
      asked += 1;

      const id = SearchId.of(`search_${asked}`);
      const budget = await memory.budgetRepository.opened(
        LineSearchBudget.open({ ...STATION, at: now }),
      );

      try {
        const admitted = budget.admit(
          {
            searchId: id,
            ceiling: BUDGET.ceiling,
            pool: 'search',
            admittedAt: now,
          },
          stationId,
          await months.ceilingsOf(lineId, policy, now),
          await months.spendingOf(lineId, now, 'USD'),
        );

        await memory.budgetRepository.save(admitted);
      } catch (error) {
        if (error instanceof MonthlyCeilingReachedError) {
          return error.fitsOnceJudged;
        }
        throw error;
      }

      waiting.push({ id, at: now });

      return null;
    };

    const lastReported = async (): Promise<void> => {
      for (const { run } of reports.slice(-1)) {
        await recording.spent({
          workspaceId: STATION.workspaceId.value,
          purpose: 'replays.change-judge',
          key: run,
          amount: 5,
          currency: 'USD',
        });
      }
    };

    for (const event of history) {
      const newest = running.slice(-1);
      let letIn: boolean | null = null;
      let soon: boolean | null = null;

      switch (event) {
        case 'another search asks':
          soon = await asks();
          letIn = soon === null;
          break;
        case 'the oldest let in starts': {
          const next = waiting.shift();

          if (next) {
            keep(next.id, next.at, true, usd(0));
            running.push(next.id);
          }
          break;
        }
        case 'the oldest let in is given up': {
          const next = waiting.shift();

          if (next) {
            await steps.admissionWithdrawn(lineId, next.id, next.at);
          }
          break;
        }
        case 'the newest running spends 7 on runs':
          for (const each of newest) {
            changed(each, ({ spent }) => ({
              holds: true,
              spent: spent.plus(usd(7)),
            }));
          }
          break;
        case 'judging the newest running costs 5':
          for (const each of newest) {
            reports.push({ run: `run_${reports.length}`, search: each });
            await lastReported();
          }
          break;
        case 'the last judging is reported again':
          await lastReported();
          break;
        case 'the oldest running ends':
          for (const each of running.splice(0, 1)) {
            changed(each, ({ spent }) => ({ holds: false, spent }));
          }
          break;
        case 'a quarter of an hour passes':
          now = new Date(now.getTime() + 15 * MINUTE);
          break;
        case 'the month turns':
          now = new Date(NEXT_MONTH + MINUTE);
          break;
        case 'the ceiling is raised':
          policy = policyOf(MONTH.raised);
          break;
        case 'the ceiling is lowered':
          policy = policyOf(MONTH.lowered);
          break;
        case 'a calibration is judged twice':
          await judgedTwice(null);
          break;
        case 'the newest running is judged twice':
          for (const each of newest) {
            await judgedTwice(each);
          }
          break;
        case 'the oldest verdicts come in':
          await verdictsIn();
          break;
        case 'a day passes':
          now = new Date(now.getTime() + DAY);
          break;
      }

      after.push({
        letIn,
        soon,
        committed: (await months.of(lineId, policy, now)).tally.search.amount,
      });
    }

    observe('after each', after);
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'after each',
      'whether each search was let in, and what the month committed after each event',
      seen(observations, 'after each'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'an event fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'the month holds nothing of a search let in',
      law: 'whether each search was let in, and what the month committed after each event',
      history: { enumerated: 0 },
      corrupt: saying('after each', [
        { letIn: true, soon: null, committed: 0 },
      ]),
    },
    {
      name: 'the month holds nothing of a second judging',
      law: 'whether each search was let in, and what the month committed after each event',
      history: { enumerated: HISTORIES.findIndex(isKeptOutByAJudging) },
      corrupt: toldThen(0, true),
    },
    {
      name: 'a search only a second judging keeps out is told to wait for the next month',
      law: 'whether each search was let in, and what the month committed after each event',
      history: { enumerated: HISTORIES.findIndex(isKeptOutByAJudging) },
      corrupt: toldThen(HELD, false),
    },
  ],
});

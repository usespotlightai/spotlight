import { ChangeJudging } from '@replays/domain/aggregates/change-judging.aggregate';
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import { ReplayRejudgingRequested } from '@replays/domain/events/replay-rejudging-requested.event';
import { ChangeJudgingVersionConflictError } from '@replays/domain/exceptions/change-judging-version-conflict.error';
// Whom the judge is asked about a second time, how often, and what the month of the line holds and counts for it, while
// two servers work side by side.
//
//   the judge was unstable; a newer replay ended; Spotlight looks  // → each of its runs is asked about once; the month holds both
//   two servers look at once; each hears each request twice        // → still once
//   a search takes the month just before it is locked              // → nothing is asked; the station says what it waits for
import {
  aReplay,
  aSet,
  BY,
  candidateOf,
  endOf,
  JUDGE,
  later,
  measuresOf,
  NOW,
  PASSED,
  slots,
  STATION,
} from '@replays/domain/replays.fake-spec';
import { ChangeJudgingRound } from '@replays/domain/value-objects/change-judging-round.vo';
import type { ChangeJudgment } from '@replays/domain/value-objects/change-judgment';
import { JudgeVerdict } from '@replays/domain/value-objects/judge-verdict.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { SearchPolicy } from '@replays/domain/value-objects/search-policy.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';
import { type Point, SharedJudgings } from './second-judgings-in-memory';

const LIVE = candidateOf('live', 'candidate_live', JUDGE, 'npm test');

const OLDER = ReplayId.of('replay_older');
const NEWEST = ReplayId.of('replay_newest');
const ELSEWHERE = ReplayId.of('replay_elsewhere');
const NEXT_DOOR = ReplayId.of('replay_next_door');

const runOf = (id: ReplayId, at: number): RunId =>
  RunId.of(`${id.value}_${at}`);

const RUNS = [runOf(NEWEST, 0), runOf(NEWEST, 1)] as const;

const KINDS = [
  'a calibration',
  'a baseline of a check',
  'a replay from before calibrations judged twice',
] as const;

type Kind = (typeof KINDS)[number];

const STEPS = [
  'run 2 is judged',
  'a person stops the replay',
  'Spotlight looks',
  'two servers look at once',
  'Spotlight looks, and the replay is saved in between',
  'Spotlight looks, and a search takes the month in between',
  'the requests come to two servers at once',
  'every request so far comes again',
  'the judge answers on run 1',
  'the judge cannot judge run 2 again',
  'the search ends',
] as const;

type Step = (typeof STEPS)[number];

interface History {
  readonly kind: Kind;
  readonly steps: readonly Step[];
}

// In cents. The month has room for both second judgings, but not while a search holds most of it. Without what another station's second judging holds, it would.
const MONTH = 100;
const SEARCH = 60;
const ESTIMATE = 15;
const HELD_NEXT_DOOR = ESTIMATE;
const COST = 10;
const FIRST_COST = 4;

const POLICY = SearchPolicy.of({
  enabled: true,
  monthlyCeiling: MONTH / 100,
  currency: 'USD',
  ceiling: SEARCH / 100,
  periodMilliseconds: 1_000,
  onAlert: true,
  cooldownMilliseconds: 1_000,
  agent: null,
  iterations: 1,
  repeats: null,
  objective: null,
  requestsPerDay: 3,
});

type Second = 'not asked' | 'asked' | 'judged' | 'not judged';

interface After {
  // How many judge sessions were ordered for a second judging of each run: each is paid for.
  readonly ordered: readonly number[];
  readonly seconds: readonly Second[];
  readonly committed: number;
  // What it waits on the month with: what it needs, and what the month had committed.
  readonly waits: {
    readonly kind: string;
    readonly needs: number;
    readonly committed: number;
  } | null;
  // Which replay the station reads its judge on, and the newer one it can still be read on.
  readonly readOn: string;
  readonly newer: string | null;
}

const HISTORIES: readonly History[] = KINDS.flatMap((kind) =>
  sequences(STEPS, 4)
    // Until run 2 is judged nothing can be asked, so the longest begin with it, or with a stop before it.
    .filter(
      (steps) =>
        steps.length < 3 ||
        steps[0] === 'run 2 is judged' ||
        (steps[0] === 'a person stops the replay' &&
          steps[1] === 'run 2 is judged'),
    )
    .map((steps) => ({ kind, steps })),
);

const modelOf = ({ kind, steps }: History): readonly After[] => {
  const asked = [false, false];
  const ordered = [0, 0];
  const answers: (Second | null)[] = [null, null];
  let judged = false;
  let stopped = false;
  let searching = false;
  let requested = false;
  let waits: After['waits'] = null;

  const isEnded = (): boolean => judged && !stopped;
  const isReadInFull = (): boolean => answers.every((each) => each !== null);
  const committed = (): number =>
    HELD_NEXT_DOOR +
    // A check pays for the first judgings of its baseline itself.
    (judged && kind !== 'a baseline of a check' ? FIRST_COST : 0) +
    (searching ? SEARCH : 0) +
    answers.filter((each) => each !== null).length * COST +
    ordered.filter((count, at) => count > 0 && answers[at] === null).length *
      ESTIMATE;
  const order = (): void => {
    if (requested) {
      ordered.fill(1);
    }
  };
  const look = (): void => {
    waits = null;

    if (!isEnded() || asked[0]) {
      return;
    }

    const needs = RUNS.length * ESTIMATE;

    if (committed() + needs > MONTH) {
      waits = { kind: 'judged-twice', needs, committed: committed() };
      return;
    }
    asked.fill(true);
    requested = true;
    order();
  };
  const answer = (at: number, as: Second): void => {
    if (ordered[at] === 1 && answers[at] === null) {
      answers[at] = as;
    }
  };

  return steps.map((step): After => {
    switch (step) {
      case 'run 2 is judged':
        if (!judged && !stopped && kind === 'a calibration') {
          asked.fill(true);
          requested = true;
        }
        judged = true;
        break;
      case 'a person stops the replay':
        stopped = stopped || (!judged && kind === 'a calibration');
        break;
      case 'Spotlight looks':
      case 'two servers look at once':
      case 'Spotlight looks, and the replay is saved in between':
        look();
        break;
      case 'Spotlight looks, and a search takes the month in between':
        searching = true;
        look();
        break;
      case 'the requests come to two servers at once':
      case 'every request so far comes again':
        order();
        break;
      case 'the judge answers on run 1':
        answer(0, 'judged');
        break;
      case 'the judge cannot judge run 2 again':
        answer(1, 'not judged');
        break;
      case 'the search ends':
        searching = false;
        break;
    }

    return {
      ordered: [...ordered],
      seconds: answers.map(
        (each, at) => each ?? (asked[at] ? 'asked' : 'not asked'),
      ),
      committed: committed(),
      waits,
      readOn: isReadInFull() ? NEWEST.value : OLDER.value,
      newer: isEnded() && !isReadInFull() ? NEWEST.value : null,
    };
  });
};

const verdictOf = (passes: boolean): JudgeVerdict =>
  JudgeVerdict.of({
    claimResults: JUDGE.claims.map(() => passes),
    claims: JUDGE.claims,
    passThreshold: 1,
    model: 'judge/model',
    reference: true,
    reasons: [],
    guidance: null,
  });

const JUDGED: ChangeJudgment = {
  judged: true,
  claimResults: JUDGE.claims.map(() => true),
  inapplicable: [],
  reasons: [],
  guidance: null,
  reference: true,
  question: 'change',
  model: 'judge/model',
};

const NOT_JUDGED: ChangeJudgment = { judged: false, failure: 'no-evidence' };

// One task replayed twice, whose runs ended and wait for the judge.
const awaitingTheJudge = (id: ReplayId, kind: Kind, at: number): Replay => {
  let next = 0;
  const started = aReplay({
    id: id.value,
    candidate: LIVE,
    count: 1,
    repeats: 2,
    calibration: kind === 'a calibration',
    baseline: kind === 'a baseline of a check',
    at: later(at),
    ceiling: 100,
  }).reserving(
    slots(2),
    () => {
      next += 1;

      return runOf(id, next - 1);
    },
    later(at),
  );

  return [0, 1].reduce(
    (replay, place) =>
      replay
        .confirm(runOf(id, place), LIVE.fingerprint, later(at))
        .recordRunEnd(runOf(id, place), endOf('completed'))
        .measure(runOf(id, place), measuresOf(1), later(at + 1))
        .recordReview(runOf(id, place), PASSED, null, later(at + 2)),
    started,
  );
};

const judgedAt = (replay: Replay, run: RunId, at: number): Replay =>
  replay.recordVerdict(run, verdictOf(true), later(at));

const judgedOnce = (run: RunId): ChangeJudging =>
  ChangeJudging.requested({
    runId: run,
    workspaceId: STATION.workspaceId,
    teamId: STATION.teamId,
    criteria: JUDGE,
    reference: RunId.of('run_accepted'),
    referenceStacks: [],
    judgedBy: null,
    now: NOW,
  })
    .leaseJob(NOW)
    .recordJudgment(JUDGED, NOW);

// The judge agreed with itself on one run of two, on an older calibration; the runs of the newest wait for it. Another
// line has a second judging out as well, and so has another station of this line.
const begun = (kind: Kind): SharedJudgings => {
  const shared = new SharedJudgings(aSet(1), LIVE, POLICY, later(1_000_000));
  const older = [0, 1].reduce(
    (replay, at) => judgedAt(replay, runOf(OLDER, at), 10_000 + at),
    awaitingTheJudge(OLDER, 'a calibration', 0),
  );
  const elsewhere = aReplay({ id: ELSEWHERE.value, count: 1 }).reserving(
    slots(1),
    () => runOf(ELSEWHERE, 0),
    NOW,
  );
  const nextDoor = aReplay({ id: NEXT_DOOR.value, count: 1 }).reserving(
    slots(1),
    () => runOf(NEXT_DOOR, 0),
    NOW,
  );

  shared.store(
    [0, 1].reduce(
      (replay, at) =>
        replay.recordRejudgment(runOf(OLDER, at), verdictOf(at === 0)),
      older,
    ),
  );
  shared.store(
    judgedAt(awaitingTheJudge(NEWEST, kind, 20_000), RUNS[0], 30_000),
  );
  shared.storeElsewhere(elsewhere, LineId.of('line_2'));
  shared.storeElsewhere(nextDoor, STATION.lineId);
  for (const run of [...RUNS, runOf(ELSEWHERE, 0), runOf(NEXT_DOOR, 0)]) {
    shared.storeJudging(judgedOnce(run));
  }
  for (const id of [ELSEWHERE, NEXT_DOOR]) {
    shared.storeJudging(
      judgedOnce(runOf(id, 0)).requeued('judge_elsewhere', shared.now),
    );
  }

  return shared;
};

const secondOf = (replay: Replay | null, at: number): Second => {
  const second = replay?.entries[at]?.secondJudging ?? null;

  if (second === null) {
    return 'not asked';
  }

  return second.pending ? 'asked' : second.verdict ? 'judged' : 'not judged';
};

const cents = (amount: number): number => Math.round(amount * 100);

oracleProperty({
  id: 'replays-second-judging-orders',
  law: {
    statement:
      'A second judging of a run is ordered once, whoever asks: a calibration as its last run is judged, or Spotlight for a newer replay of the live config while the station’s judge was last read as unstable. Two servers at once, a request that comes twice, or another save of the replay in between order no second one. It is asked of the judge the replay started under, also where the first judging does not say its judge. The month of the line holds the estimate of each from its order until its answer, and counts from then on what it cost, once, however often that is told, whichever kind of replay it is; what judging a run the first time cost it counts too, but not of a check’s baseline; one at another station of the line holds its estimate too, one of another line nothing. Spotlight asks for all runs of a replay or for none: when the month, read as it is once locked, has no room for all of them, nothing is asked, and the station waits with what they need. A replay that a person stopped is not judged twice. An answer that comes twice counts once, and the station reads its judge on the newer replay once all its answers are in.',
    authority:
      "judge-proposals.service.ts, at rejudgingAsked: 'Asked for with the replay's change, so the month holds each second judging from then on; the event that asks for it finds it asked', and at judgedTwice: 'Read once the month is locked, so that a second judging asked for meanwhile is seen.' search-month.ts, at secondJudgings: 'What judging the runs of its stations' replays a second time holds while the verdicts are out, on top of what it spent.' record-judge-spend.service.ts: 'so that its ceiling and its line's month see each once'.",
    limits:
      'One station, one older calibration and one newer replay of one task twice, with a written month and one search beside it at another station. What asks and what answers are the real services, over a store in memory in which one server’s step comes between at three points of the other’s transaction: before the month is locked, once the replay is read under that lock, and before a judging is added. The database’s own waiting is not run: a second look under a held lock is refused, not queued. That the end of a replay makes Spotlight look is not covered, nor are proposals for the claims, a judge that changes, or verdicts that nobody waits for any longer. The month is one month: a step into the next is not taken. Which spends it counts comes from the domain’s rule here, over spends in memory; the ledger’s own query, which builds on the same rule, runs only in judge-claim-proposals.e2e-spec.ts. A calibration that a search kept is not among the replays: where that search began last month, its second judgings are held this month while they are out, but their cost goes to that search, which this month does not count. The month does not hold the second judgings of a calibration until their requests arrive, as the code has it.',
  },
  owns: [
    'src/contexts/replays/application/services/request-replay-rejudging.service.ts#RequestReplayRejudging.requested',
    'src/contexts/replays/application/services/request-change-judging.service.ts#RequestChangeJudging.requeue',
    'src/contexts/replays/application/services/record-replay-verdict.service.ts#RecordReplayVerdict.changeJudged',
    'src/contexts/replays/application/services/record-replay-verdict.service.ts#RecordReplayVerdict.changeJudgingFailed',
    'src/contexts/replays/application/services/judge-proposals.service.ts#JudgeProposals.judgedTwice',
    'src/contexts/replays/application/services/set-healths.service.ts#SetHealths.judgeOf',
  ],
  histories: HISTORIES,
  label: ({ kind, steps }) => `${kind}: ${steps.join('; ') || 'nothing'}`,
  model: modelOf,
  driver: noting(async ({ kind, steps }: History, observe) => {
    const shared = begun(kind);
    const heard = new Set<DomainEvent>();
    const after: After[] = [];

    const requests = (): readonly DomainEvent[] =>
      shared.events.filter((each) => each instanceof ReplayRejudgingRequested);
    const lookedWith = async (
      point: Point,
      step: () => Promise<void>,
    ): Promise<void> => {
      shared.onceAt(point, step);
      await shared.one.look();
      await shared.letPass();
    };
    // Its answer is heard by both servers, and so is what it cost.
    const answered = async (
      run: RunId,
      judgment: ChangeJudgment,
    ): Promise<void> => {
      const from = shared.events.length;

      if (!(await shared.answered(run, judgment))) {
        return;
      }
      for (const server of [shared.one, shared.other]) {
        for (const event of shared.events.slice(from)) {
          await server.heard(event);
        }
        await server.spent(
          ChangeJudgingRound.of({ runId: run, judging: 2, attempt: 1 }),
          COST / 100,
        );
      }
    };

    const judge = (await shared.found(NEWEST))?.judgedBy;

    for (const step of steps) {
      shared.now = new Date(shared.now.getTime() + 60_000);

      switch (step) {
        case 'run 2 is judged':
          await shared.change(NEWEST, (replay) =>
            replay.recordVerdict(RUNS[1], verdictOf(true), shared.now),
          );
          // Its first judging took two tries, and the second one answered.
          await shared.one.spent(
            ChangeJudgingRound.of({ runId: RUNS[1], judging: 1, attempt: 2 }),
            FIRST_COST / 100,
          );
          break;
        case 'a person stops the replay':
          await shared.change(NEWEST, (replay) =>
            kind === 'a calibration' && replay.isStoppable
              ? replay.stopCalibration(shared.now, BY)
              : replay,
          );
          break;
        case 'Spotlight looks':
          await shared.one.look();
          break;
        case 'two servers look at once':
          await lookedWith('before the month is locked', () =>
            shared.other.look(),
          );
          break;
        case 'Spotlight looks, and the replay is saved in between':
          await lookedWith('once the replay is read', () =>
            shared.change(NEWEST, (replay) => replay),
          );
          break;
        case 'Spotlight looks, and a search takes the month in between':
          await lookedWith('before the month is locked', async () => {
            shared.searchHolding(SEARCH / 100);
          });
          break;
        case 'the requests come to two servers at once':
          for (const request of requests()) {
            if (heard.has(request)) {
              continue;
            }
            heard.add(request);
            shared.onceAt('before a second judging is added', () =>
              shared.other.heard(request),
            );
            try {
              await shared.one.heard(request);
            } catch (error) {
              // The server that comes second tries again, as with any event it could not work.
              if (!(error instanceof ChangeJudgingVersionConflictError)) {
                throw error;
              }
              await shared.one.heard(request);
            }
            await shared.letPass();
          }
          break;
        case 'every request so far comes again':
          for (const request of requests()) {
            await shared.one.heard(request);
            await shared.other.heard(request);
          }
          break;
        case 'the judge answers on run 1':
          await answered(RUNS[0], JUDGED);
          break;
        case 'the judge cannot judge run 2 again':
          await answered(RUNS[1], NOT_JUDGED);
          break;
        case 'the search ends':
          shared.searchHolding(null);
          break;
      }

      const replay = await shared.found(NEWEST);
      const reading = await shared.judgeRead();
      const wait = shared.waits.get(STATION.stationId.value) ?? null;

      after.push({
        ordered: RUNS.map((run) => shared.ordered.get(run.value) ?? 0),
        seconds: RUNS.map((_, at) => secondOf(replay, at)),
        committed: await shared.committed(),
        waits: wait && {
          kind: wait.kind,
          needs: cents(wait.estimate.amount),
          committed: cents(wait.committed.amount),
        },
        readOn: reading?.replayId.value ?? 'nothing',
        newer: reading?.newer?.replayId.value ?? null,
      });
    }

    const otherJudges = shared.orderedUnder.filter((each) => each !== judge);

    observe('logged', shared.warned);
    observe('other judges', otherJudges);
    observe('after each', after);
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs('logged', 'no errors', seen(observations, 'logged'), []) ??
    differs(
      'other judges',
      'the judge the replay started under is asked',
      seen(observations, 'other judges'),
      [],
    ) ??
    differs(
      'after each',
      'each second judging is ordered once and the month counts it once',
      seen(observations, 'after each'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'another judge is asked',
      law: 'the judge the replay started under is asked',
      history: { enumerated: 0 },
      corrupt: saying('other judges', ['judge_elsewhere']),
    },
    {
      name: 'something nobody did is told',
      law: 'each second judging is ordered once and the month counts it once',
      history: { enumerated: 0 },
      corrupt: saying('after each', ['more']),
    },
  ],
});

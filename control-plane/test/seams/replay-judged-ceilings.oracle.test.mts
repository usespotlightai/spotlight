// What a replay spent on its runs and on judging them, against the ceiling that pays for both, in cents.
//
//   runs 300, judging 700, ceiling 1000            // → a calibration pauses, any other replay ends there
//   runs 300, judging 699                          // → it goes on, and the next judging is paid
//   a search's other replay spent the rest         // → its replay ends though its own runs cost little
//   a judge proposal marks a run at the ceiling    // → it marks it: it has a budget of its own
import type { ChangeJudgePort } from '@replays/application/ports/change-judge.port';
import type { PairJudgePort } from '@replays/application/ports/pair-judge.port';
import { JudgedCeilings } from '@replays/application/services/judged-ceilings.service';
import { OwnWorkJudgment } from '@replays/domain/aggregates/own-work-judgment.aggregate';
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import {
  aBudget,
  aReplay,
  BY,
  candidateOf,
  FINGERPRINT,
  measuresOf,
  NOW,
  runIds,
  SEARCH_ID,
  slots,
} from '@replays/domain/replays.fake-spec';
import type { OwnWorkJudgmentRepository } from '@replays/domain/repositories/own-work-judgment.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import { AcceptedReference } from '@replays/domain/value-objects/accepted-reference.vo';
import { ChangeJudgingRound } from '@replays/domain/value-objects/change-judging-round.vo';
import type { JudgingAttempt } from '@replays/domain/value-objects/judging-attempt';
import { Money } from '@replays/domain/value-objects/money.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';
import { SharedReplayRuns } from './replay-runs-in-memory';

const CEILING = 1_000;

// What a run that reported no price counts as, where the replay has a rate for it.
const UNPRICED_RATE = 200;

const KINDS = ['calibration', 'check', 'search'] as const;

// What was just judged: the attempt at a run of the replay, two runs side by side, or a run of no replay here.
const SETTLED = [
  'first',
  'claim',
  'proposal',
  'own work',
  'pair',
  'elsewhere',
] as const;

type Settled = (typeof SETTLED)[number];

const ATTEMPTS: Readonly<Record<Exclude<Settled, 'pair'>, JudgingAttempt>> = {
  first: 1,
  claim: 3,
  proposal: 5,
  'own work': 7,
  elsewhere: 1,
};

const MEANWHILE = [
  'nothing',
  'a person stops it',
  'more is judged',
  'another run ends',
] as const;

interface History {
  readonly kind: (typeof KINDS)[number];
  // What the first run cost; the second reported no price, and two more still go.
  readonly run: number;
  readonly rated: boolean;
  readonly judged: number;
  // Judging it also cost this in another currency, which no ceiling in dollars covers.
  readonly foreign: boolean;
  // For a search: what it recorded for what ended, and what another of its replays that still goes cost.
  readonly recorded: number;
  readonly sibling: number;
  readonly searchEnded: 'at its ceiling' | null;
  readonly settled: Settled;
  // Comes once the replay is read, before it is locked.
  readonly meanwhile: (typeof MEANWHILE)[number];
}

const histories: readonly History[] = KINDS.flatMap((kind) =>
  [0, 300, 1_000].flatMap((run) =>
    [false, true].flatMap((rated) =>
      [0, 499, 500, 699, 700, 701].flatMap((judged) =>
        (kind === 'search'
          ? [0, 100].flatMap((recorded) =>
              [0, 400].flatMap((sibling) =>
                ([null, 'at its ceiling'] as const).map((searchEnded) => ({
                  foreign: false,
                  recorded,
                  sibling,
                  searchEnded,
                })),
              ),
            )
          : [false, true].map((foreign) => ({
              foreign,
              recorded: 0,
              sibling: 0,
              searchEnded: null,
            }))
        ).flatMap((more) =>
          SETTLED.filter(
            // Only a calibration judges the work people sent back.
            (settled) => settled !== 'own work' || kind === 'calibration',
          ).flatMap((settled) =>
            MEANWHILE.filter(
              (each) =>
                each !== 'a person stops it' ||
                kind === 'calibration' ||
                more.searchEnded !== null,
            ).map((meanwhile) => ({
              kind,
              run,
              rated,
              judged,
              ...more,
              settled,
              meanwhile,
            })),
          ),
        ),
      ),
    ),
  ),
);

const MORE = 300;

type Stage = 'goes on' | 'paused' | 'ended at its ceiling' | 'stopped';

type Answer = 'judges' | 'holds' | 'stops';

const RUN = 'replay_run_0';

const SENT_BACK = 'original_sent_back';

const dollars = (cents: number): Money => Money.of(cents / 100, 'USD');

const stageOf = (replay: Replay | null): Stage | null => {
  switch (replay?.current) {
    case 'paused':
      return 'paused';
    case 'ceiling-reached':
      return 'ended at its ceiling';
    case 'stopped':
      return 'stopped';
    case 'queued':
    case 'running':
      return 'goes on';
    case 'finished':
    case undefined:
      return null;
  }
};

oracleProperty({
  id: 'replay-judged-ceilings',
  law: {
    statement:
      "A replay's ceiling pays for its runs and for judging them together. Once both reach it, a calibration of the station pauses and any other replay ends there, and no judging of its runs starts any more: a calibration holds it until it resumes, and any other replay, or a calibration that was stopped, ends it unjudged. One cent below, all goes on. A replay of a search shares the ceiling of the search with what the search recorded, with its other replays that still go and with all judging of the search. A run without a price counts at the rate of its replay, and judging in another currency counts nothing. The marks of a judge proposal and a run of no replay are never held back, and never end a replay. That a person stopped the replay meanwhile stays so.",
    authority:
      "judged-ceilings.service.ts, at its class: 'Once a replay's run is judged, stops the replay when its runs and judging, with whatever shares its ceiling, reached that ceiling: a replay outside a search its own, a search's the whole search's (R10-21).' At judgingAtCeiling: 'a paused calibration holds it; a judge proposal's marks spend their own budget.' And: 'A calibration stopped while paused stays bound by the ceiling it paused at.' spent-so-far.ts, at ceilingStopsJudging: 'A replay that reached its ceiling, or whose search did or spent it so far, starts no new judge session; one already asked for may finish (R11-P1-78).'",
    limits:
      'What the search recorded and what its judging cost are given, not read from its runs: search-ceilings holds those. Replays with a part of their ceiling kept for judging are not here. Whether a replay other than a calibration still judges after a person stopped it, while its search did not end at its ceiling, is not said by any rule, so it is left out. That the session is not started when the answer says so is in the specs of WorkChangeJudgings.',
  },
  owns: [
    'src/contexts/replays/application/services/judged-ceilings.service.ts#JudgedCeilings.judged',
    'src/contexts/replays/application/services/judged-ceilings.service.ts#JudgedCeilings.judgingAtCeiling',
    'src/contexts/replays/domain/services/spent-so-far.ts#searchSpentSoFar',
    'src/contexts/replays/domain/services/spent-so-far.ts#replaySpentSoFar',
    'src/contexts/replays/domain/services/spent-so-far.ts#judgingAtCeilingOf',
    'src/contexts/replays/domain/aggregates/replay.aggregate.ts#Replay.spentSoFarAt',
  ],
  histories,
  label: (history) => {
    const { kind, run, rated, judged, foreign, settled, meanwhile } = history;
    const { recorded, sibling, searchEnded } = history;

    return [
      `${kind}: runs ${run}${rated ? ' and one at the rate' : ''}, judging ${judged}${foreign ? ' and some in euros' : ''}`,
      ...(kind === 'search'
        ? [
            `search recorded ${recorded}, other replay ${sibling}${searchEnded === null ? '' : `, ended ${searchEnded}`}`,
          ]
        : []),
      `judged: ${settled}`,
      meanwhile,
    ].join('; ');
  },
  model: (
    history,
  ): {
    readonly stage: Stage;
    readonly answers: Readonly<Record<string, Answer>>;
  } => {
    const { kind, run, rated, recorded, sibling, searchEnded } = history;
    const before = run + (rated ? UNPRICED_RATE : 0);
    const runs = before + (history.meanwhile === 'another run ends' ? MORE : 0);
    const judging =
      history.judged + (history.meanwhile === 'more is judged' ? MORE : 0);
    const spent = runs + judging + recorded + sibling;
    const full = spent >= CEILING;
    const told = !['proposal', 'elsewhere'].includes(history.settled);
    const stage: Stage =
      history.meanwhile === 'a person stops it'
        ? 'stopped'
        : // Its runs alone met the ceiling before anything was judged; a replay of a search has a wider one of its own.
          (kind !== 'search' && runs >= CEILING) || (told && full)
          ? kind === 'calibration'
            ? 'paused'
            : 'ended at its ceiling'
          : 'goes on';
    const its: Answer =
      full || searchEnded !== null || stage === 'ended at its ceiling'
        ? kind === 'calibration' && stage !== 'stopped'
          ? 'holds'
          : 'stops'
        : 'judges';

    return {
      stage,
      answers: {
        first: its,
        claim: its,
        proposal: 'judges',
        'own work': kind === 'calibration' ? its : 'judges',
        elsewhere: 'judges',
      },
    };
  },
  driver: noting(async (history: History, observe) => {
    const { kind, run, rated, recorded, sibling, searchEnded } = history;
    const candidate = candidateOf(kind === 'calibration' ? 'live' : 'searched');
    const ids = runIds();
    const started = (id: string): Replay =>
      aReplay({
        id,
        count: 5,
        candidate,
        // The replay of a search has room of its own beyond what the search has.
        ceiling: (kind === 'search' ? 5 * CEILING : CEILING) / 100,
        ...(rated ? { unpricedRate: UNPRICED_RATE / 100 } : {}),
        ...(kind === 'calibration' ? { calibration: true, repeats: 2 } : {}),
        ...(kind === 'search' ? { searchId: SEARCH_ID } : {}),
      });
    let replay = started('replay_1').reserving(slots(4), ids, NOW);

    for (const [at, cost] of [run / 100, null].entries()) {
      const its = RunId.of(`replay_run_${at}`);

      replay = replay
        .confirm(its, FINGERPRINT, NOW)
        .measure(its, measuresOf(cost), NOW);
    }

    const other = started('replay_2').reserving([4, 5], ids, NOW);
    const otherRun = RunId.of('replay_run_4');
    const shared = new SharedReplayRuns(
      [
        replay,
        ...(kind === 'search'
          ? [
              other
                .confirm(otherRun, FINGERPRINT, NOW)
                .measure(otherRun, measuresOf(sibling / 100), NOW),
            ]
          : []),
      ],
      candidate,
    );
    let judged = 0;
    const isJudged = async (cents: number, currency = 'USD'): Promise<void> => {
      if (currency === 'USD') {
        judged += cents;
      }
      await shared.memory.replaySpendRepository.record({
        workspaceId: replay.workspaceId,
        purpose: 'replays.change-judge',
        key: `judging_${currency}_${judged}`,
        replayId: replay.id,
        lineId: replay.station.lineId,
        stationId: replay.station.stationId,
        spent: Money.of(cents / 100, currency),
        at: NOW,
      });
      // Another replay's judging is no concern of a ceiling of its own.
      await shared.memory.replaySpendRepository.record({
        workspaceId: replay.workspaceId,
        purpose: 'replays.change-judge',
        key: `judging_of_another_${currency}_${judged}`,
        replayId: other.id,
        lineId: replay.station.lineId,
        stationId: replay.station.stationId,
        spent: Money.of(9, currency),
        at: NOW,
      });
    };
    let meanwhile = history.meanwhile !== 'nothing';
    const comes = async (): Promise<void> => {
      switch (history.meanwhile) {
        case 'nothing':
          return;
        case 'more is judged':
          return isJudged(MORE);
        case 'a person stops it':
          return shared.change('replay_1', (each) =>
            each.stop(NOW, BY, 'requested'),
          );
        case 'another run ends': {
          const third = RunId.of('replay_run_2');

          return shared.change('replay_1', (each) =>
            each
              .confirm(third, FINGERPRINT, NOW)
              .measure(third, measuresOf(MORE / 100), NOW),
          );
        }
      }
    };

    await isJudged(history.judged);
    if (history.foreign) {
      await isJudged(900, 'EUR');
    }

    const ownWork = OwnWorkJudgment.requested({
      replayId: replay.id,
      workspaceId: replay.workspaceId,
      original: RunId.of(SENT_BACK),
      taskId: TaskId.of('task_1'),
      reference: AcceptedReference.of({
        run: RunId.of('run_accepted'),
        stacks: [],
      }),
      checks: null,
      at: NOW,
    });
    const attempt =
      history.settled === 'pair' ? null : ATTEMPTS[history.settled];
    const ceilings = new JudgedCeilings(
      partial<ChangeJudgePort>({
        roundOf: ({ key }) =>
          attempt === null
            ? null
            : ChangeJudgingRound.of({
                runId: RunId.of(key),
                judging: attempt,
                attempt: 1,
              }),
      }),
      partial<PairJudgePort>({
        roundOf: ({ key }) =>
          attempt === null
            ? partial<NonNullable<ReturnType<PairJudgePort['roundOf']>>>({
                runId: RunId.of(key),
              })
            : null,
      }),
      {
        ...shared.repository,
        locked: async (id) => {
          if (meanwhile) {
            meanwhile = false;
            await comes();
          }

          return shared.found(id.value);
        },
      },
      partial<SearchRepository>({
        find: async (id) =>
          id.equals(SEARCH_ID)
            ? partial<Search>({
                id: SEARCH_ID,
                budget: aBudget({ ceiling: CEILING / 100 }),
                spent: dollars(recorded),
                judged: dollars(judged),
                unendedReplays: [replay.id, other.id],
                stopReason: searchEnded === null ? null : 'ceiling-reached',
              })
            : null,
      }),
      shared.memory.replaySpendRepository,
      { now: () => NOW, sleep: async () => {} },
      { inTransaction: (work) => work() },
      partial<OwnWorkJudgmentRepository>({
        newestOf: async (original) =>
          original.equals(ownWork.original) ? ownWork : null,
      }),
    );
    const session = {
      workspaceId: replay.workspaceId.value,
      purpose: 'replays.change-judge',
      key: {
        first: RUN,
        claim: RUN,
        proposal: RUN,
        pair: RUN,
        'own work': SENT_BACK,
        elsewhere: 'run_elsewhere',
      }[history.settled],
    };

    await ceilings.judged(session);
    // The news of a judging may come twice; where something comes between, the first must have read it.
    if (history.meanwhile === 'nothing') {
      await ceilings.judged(session);
    }
    if (meanwhile) {
      // The replay was never locked: what comes between came after.
      await comes();
    }

    observe('stage', stageOf(shared.found('replay_1')));

    const answers: Record<string, Answer> = {};

    for (const [name, asked] of Object.entries(ATTEMPTS)) {
      answers[name] = await ceilings.judgingAtCeiling(
        RunId.of(
          name === 'own work'
            ? SENT_BACK
            : name === 'elsewhere'
              ? 'run_elsewhere'
              : RUN,
        ),
        asked,
      );
    }
    observe(
      'answers',
      kind === 'calibration' ? answers : { ...answers, 'own work': 'judges' },
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no failure', seen(observations, 'error'), null) ??
    differs(
      'stage',
      'the ceiling covers runs and judging',
      seen(observations, 'stage'),
      expected.stage,
    ) ??
    differs(
      'answers',
      'no judging starts at the ceiling',
      seen(observations, 'answers'),
      expected.answers,
    ) ??
    pass,
  calibrations: [
    {
      name: 'a replay that goes on past its ceiling',
      law: 'the ceiling covers runs and judging',
      history: { enumerated: 0 },
      corrupt: saying('stage', 'ended at its ceiling'),
    },
    {
      name: 'a judging that starts at the ceiling',
      law: 'no judging starts at the ceiling',
      history: { enumerated: 0 },
      corrupt: saying('answers', {}),
    },
  ],
});

// A cost search tries the cheaper models one at a time, cheapest first, and stops at the first that passes.
//
//   haiku cuts the cost but breaks tasks, sonnet cuts it  // → haiku failed, sonnet passed, opus is skipped
//   the word of haiku's end is missed                     // → the next look says the same of it
import {
  A_JUDGE,
  A_JUDGE_PROFILE,
  judgesReading,
} from '@replays/application/ports/judges.fake-spec';
import {
  CLOCK,
  signalsShowing,
  TRANSACTION,
} from '@replays/application/services/replays.fake-spec';
import type { SignalledReplays } from '@replays/application/services/signalled-replays.service';
import { StartSearchReplays } from '@replays/application/services/start-search-replays.service';
import { ReplayEnded } from '@replays/domain/events/replay-ended.event';
import { SearchReplaysPlanned } from '@replays/domain/events/search-replays-planned.event';
import { PatternSignalsUnreadError } from '@replays/domain/exceptions/pattern-signals-unread.error';
import { BY, NOW } from '@replays/domain/replays.fake-spec';
import { ReplayThreshold } from '@replays/domain/value-objects/replay-threshold.vo';
import type { JudgeReading } from '@replays/domain/value-objects/team-judge.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';
import {
  agentRuns,
  PATTERN,
  patternSearch,
  proposed,
  ranToItsEnd,
  recordingIn,
  replayNamed,
  reproduced,
  SEED,
  stored,
} from './searches-in-memory';

// Cheapest first.
const RUNGS = ['haiku', 'sonnet', 'opus'] as const;

type Rung = (typeof RUNGS)[number];

const WENT = [
  'cuts the cost',
  'cuts the cost, but breaks tasks',
  'costs as much',
  'is stopped',
] as const;

type Went = (typeof WENT)[number];

const TOLD = [
  'by its event',
  'by a look, as its event was missed',
  'by its event, then by a look',
  'by a look, then by its event',
  'by a look that cannot read the runs, then by another',
  'by its event while the runs cannot be read, then by a look',
] as const;

type Told = (typeof TOLD)[number];

const JUDGES = [
  'the judge stays',
  'the judge is set again as each replays',
  'the judge is away as each is planned, then set again',
] as const;

interface History {
  readonly went: Readonly<Record<Rung, Went>>;
  readonly told: Told;
  readonly judge: (typeof JUDGES)[number];
  // Its agent proposes each once the one before ended, or all before any did.
  readonly oneByOne: boolean;
}

// How each model went, up to the first that passes: what a dearer one would have done after it is never known, so one way of that is enough.
const ALL_WENT: readonly History['went'][] = WENT.flatMap((haiku) =>
  (haiku === 'cuts the cost' ? WENT.slice(0, 1) : WENT).flatMap((sonnet) =>
    (haiku === 'cuts the cost' || sonnet === 'cuts the cost'
      ? WENT.slice(0, 1)
      : WENT
    ).map((opus) => ({ haiku, sonnet, opus })),
  ),
);

type State = 'unproposed' | 'replaying' | 'passed' | 'failed' | 'skipped';

interface After {
  // The rungs whose replay was ever started.
  readonly started: readonly Rung[];
  readonly rungs: readonly State[];
}

const READS: Extract<JudgeReading, { status: 'set' }> = {
  status: 'set',
  judge: A_JUDGE,
  profile: A_JUDGE_PROFILE,
};

const UNREADABLE = partial<SignalledReplays>({
  of: async () => null,
  dropsOf: async () => null,
});

const AGENT_RUN = RunId.of('agent_run_1');

// More than the runs of any replay here.
const RUNS_OF = (name: string): readonly string[] =>
  Array.from({ length: 40 }, (_, at) => `${name}/${at + 1}`);

oracleProperty({
  id: 'search-cost-ladder',
  law: {
    statement:
      'A cost search replays the cheaper models one at a time, cheapest first. A model passes when its replay finished, cut the cost pattern and broke no more tasks than the station allows. The first that passes ends it: the dearer ones are never replayed. One that does not pass gives the next its turn. This holds whether its agent proposed them all at once or one by one, whether the word of an end came as its event, in a later look at the search, or both ways, and whenever the team’s judge was away or set again. While the runs cannot be read for the pattern, no model whose replay finished is called passed or failed.',
    authority:
      "search.aggregate.ts, at waitingRungs: 'A cost ladder replays one rung at a time: a rung waits for the one before it (R11-P2-75).' At acceptProposal: 'On a cost ladder, a rung goes untried once one passed (R11-P2-75).' At improvedBy: 'on a cost ladder, a rung passes only when it cut the pattern within the regression limit'. search.cost-ladder.spec.ts: 'replays one rung at a time, cheapest first' and 'stops early: once a rung passes, the dearer rungs go untried at no cost'. record-search-progress.pattern.spec.ts: 'lets the event come again, rather than call the candidate no help, when its runs could not be scored'.",
    limits:
      'Three models, on a station that allows no broken task. The only replay that does not finish is one stopped before any run. The judge that is set again is the same one. The ways to hear of an end are tried with a judge that stays and all models proposed at once; a judge away or set again, and models proposed one by one, with one of these ways.',
  },
  owns: [
    'src/contexts/replays/domain/aggregates/search.aggregate.ts#Search.acceptProposal',
    'src/contexts/replays/domain/aggregates/search.aggregate.ts#Search.startableReplays',
    'src/contexts/replays/domain/aggregates/search.aggregate.ts#Search.improvedBy',
    'src/contexts/replays/domain/services/cost-ladder.ts#ladderRungsOf',
    'src/contexts/replays/domain/services/search-reconciliation.ts#reconciled',
    'src/contexts/replays/application/services/record-search-progress.service.ts#RecordSearchProgress.replayEnded',
    'src/contexts/replays/application/services/record-search-progress.service.ts#RecordSearchProgress.reconcile',
    'src/contexts/replays/application/services/start-search-replays.service.ts#StartSearchReplays.planned',
    'src/contexts/replays/application/services/start-search-replays.service.ts#StartSearchReplays.judgeChanged',
  ],
  histories: ALL_WENT.flatMap((went) => [
    ...TOLD.map((told): History => ({
      went,
      told,
      judge: 'the judge stays',
      oneByOne: false,
    })),
    ...JUDGES.flatMap((judge) =>
      [false, true].map((oneByOne): History => ({
        went,
        told: 'by a look, then by its event',
        judge,
        oneByOne,
      })),
    ),
  ]).filter(
    // The first of the second kind is one of the first.
    (each, at, all) =>
      all.findIndex(
        (other) => JSON.stringify(other) === JSON.stringify(each),
      ) === at,
  ),
  label: ({ went, told, judge, oneByOne }) =>
    `${RUNGS.map((each) => `${each} ${went[each]}`).join('; ')}; proposed ${oneByOne ? 'one by one' : 'at once'}; told ${told}; ${judge}`,
  model: ({ went, told, oneByOne }): readonly After[] => {
    const after: After[] = [];
    const passes = RUNGS.findIndex((each) => went[each] === 'cuts the cost');
    // Those after the first that passes are never replayed.
    const tried = passes === -1 ? RUNGS.length : passes + 1;
    const unread =
      told === 'by a look that cannot read the runs, then by another' ||
      told === 'by its event while the runs cannot be read, then by a look';

    // As of a time when so many were proposed, started and over.
    const at = (proposals: number, begun: number, over: number): After => ({
      started: RUNGS.slice(0, begun),
      rungs: RUNGS.map((_, place): State => {
        if (passes !== -1 && over > passes && place > passes) {
          return 'skipped';
        }
        if (place < over) {
          return place === passes ? 'passed' : 'failed';
        }

        return place < proposals ? 'replaying' : 'unproposed';
      }),
    });

    for (const place of RUNGS.keys()) {
      const proposals = oneByOne ? place + 1 : RUNGS.length;

      if (place >= tried) {
        after.push(at(proposals, tried, tried));
        continue;
      }
      // It replays.
      after.push(at(proposals, place + 1, place));
      // Its runs are looked at in vain. One that was stopped needs no look at them.
      if (unread && went[RUNGS[place]] !== 'is stopped') {
        after.push(at(proposals, place + 1, place));
      }
      // It is over, and the next has its turn if it was proposed.
      after.push(
        at(
          proposals,
          place + 1 < tried && !oneByOne ? place + 2 : place + 1,
          place + 1,
        ),
      );
    }

    return after;
  },
  driver: noting(async ({ went, told, judge, oneByOne }: History, observe) => {
    const runIds = agentRuns();
    const kept = await stored(
      reproduced(
        patternSearch(PATTERN.steppingDown(RUNGS), null, RUNGS.length),
        runIds,
      ),
      RUNGS,
    );
    const { memory, search, suppliers } = kept;

    suppliers.lines.threshold = ReplayThreshold.of({
      maxRegressions: 0,
      ceiling: 1_000,
      currency: 'USD',
      minGain: 0.05,
    });

    // The live config's runs cost much, and those of a model that costs as much.
    const recording = recordingIn(
      kept,
      signalsShowing(
        new Set([
          ...RUNS_OF(SEED.value),
          ...RUNGS.filter((each) => went[each] === 'costs as much').flatMap(
            (each) => RUNS_OF(replayNamed(each).value),
          ),
        ]),
      ),
    );
    const blind = recordingIn(kept, UNREADABLE);
    let reading: JudgeReading = READS;
    const starting = new StartSearchReplays(
      memory.searchRepository,
      memory.replayRepository,
      memory.candidateRepository,
      memory.setRepository,
      memory.sides,
      CLOCK,
      TRANSACTION,
      judgesReading(() => reading),
    );
    const after: After[] = [];
    const looked = (): void => {
      after.push({
        started: RUNGS.filter((each) =>
          memory.replays.has(replayNamed(each).value),
        ),
        rungs: search().ladderRungs.map((each) => each.state),
      });
    };
    // Starts what is planned, as the judge allows.
    const settled = async (): Promise<void> => {
      if (judge === 'the judge is away as each is planned, then set again') {
        reading = { status: 'unset' };
      }
      for (const event of memory.events.splice(0)) {
        if (event instanceof SearchReplaysPlanned) {
          await starting.planned(event);
        }
      }
      reading = READS;
      if (judge !== 'the judge stays') {
        await starting.judgeChanged(search().teamId);
      }
    };
    const proposes = async (rungs: readonly Rung[]): Promise<void> => {
      await memory.searchRepository.save(
        rungs.reduce(
          (built, each) => proposed(built, AGENT_RUN, each),
          search(),
        ),
      );
    };

    ranToItsEnd(kept, SEED, null);
    memory.events.splice(0);
    if (!oneByOne) {
      await proposes(RUNGS);
      await settled();
    }

    for (const rung of RUNGS) {
      const id = replayNamed(rung);

      if (oneByOne) {
        await proposes([rung]);
        await settled();
      }

      const replay = memory.replays.get(id.value);

      looked();
      if (!replay) {
        continue;
      }
      if (went[rung] === 'is stopped') {
        memory.replays.set(id.value, replay.stop(NOW, BY, 'requested'));
      } else {
        ranToItsEnd(
          kept,
          id,
          rung,
          () => went[rung] !== 'cuts the cost, but breaks tasks',
        );
      }

      const event = new ReplayEnded(
        id,
        search().workspaceId,
        search().id,
        went[rung] === 'is stopped' ? 'stopped' : 'finished',
      );
      const byEvent = () => recording.replayEnded(event);
      const byLook = () => recording.reconcile(search(), []);

      switch (told) {
        case 'by its event':
          await byEvent();
          break;
        case 'by a look, as its event was missed':
          await byLook();
          break;
        case 'by its event, then by a look':
          await byEvent();
          await byLook();
          break;
        case 'by a look, then by its event':
          await byLook();
          await byEvent();
          break;
        case 'by a look that cannot read the runs, then by another':
        case 'by its event while the runs cannot be read, then by a look':
          if (went[rung] !== 'is stopped') {
            await (
              told === 'by a look that cannot read the runs, then by another'
                ? blind.reconcile(search(), [])
                : blind.replayEnded(event)
            ).catch((error: unknown) => {
              if (!(error instanceof PatternSignalsUnreadError)) {
                throw error;
              }
            });
            looked();
          }
          await byLook();
          break;
      }
      await settled();
      looked();
    }

    observe('after each', after);
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'after each',
      'one at a time, until one passes',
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
      name: 'nothing is tried',
      law: 'one at a time, until one passes',
      history: { enumerated: 0 },
      corrupt: saying('after each', []),
    },
  ],
});

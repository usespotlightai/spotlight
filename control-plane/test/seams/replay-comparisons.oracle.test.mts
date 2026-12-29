// Which changes the judge sets side by side with the baseline's, and what a check says and costs.
//
//   a search's replay and its seed both changed the task, and people accepted it  // → the two are compared
//   the same runs, of a check                                                     // → nothing is compared, its result stands
import { PairReplayEntries } from '@replays/application/services/pair-replay-entries.service';
import { TRANSACTION } from '@replays/application/services/replays.fake-spec';
import type { ReplayCheck } from '@replays/domain/aggregates/replay-check.aggregate';
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import { ReplayEntryConcluded } from '@replays/domain/events/replay-entry-concluded.event';
import { ReplaySideBySideJudgingRequested } from '@replays/domain/events/replay-side-by-side-judging-requested.event';
import {
  aReplay,
  candidateOf,
  CONCLUDING_VERDICT,
  REFERENCE_MET,
  replayedAs,
  SEARCH_ID,
} from '@replays/domain/replays.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';
import { CheckedStation } from './replay-checks-in-memory';

const ENDS = ['passes', 'fails', 'breaks off'] as const;
type End = (typeof ENDS)[number];

interface Task {
  readonly own: End;
  readonly baseline: End;
  readonly accepted: boolean;
}

const OWNERS = [
  'a search',
  'a check that asked for its baseline',
  'a check that found the baseline of another',
] as const;

const LAST = ['its own runs', 'the baseline’s runs'] as const;

interface History {
  readonly owner: (typeof OWNERS)[number];
  readonly last: (typeof LAST)[number];
  readonly tasks: readonly [Task, Task];
}

const TASKS: readonly Task[] = ENDS.flatMap((own) =>
  ENDS.flatMap((baseline) =>
    [true, false].map((accepted): Task => ({ own, baseline, accepted })),
  ),
);

const HISTORIES: readonly History[] = OWNERS.flatMap((owner) =>
  LAST.flatMap((last) =>
    TASKS.flatMap((first) =>
      TASKS.map((second): History => ({ owner, last, tasks: [first, second] })),
    ),
  ),
);

interface Said {
  // The tasks whose changes are compared, in order.
  readonly compared: readonly string[];
  readonly measuredAgainst: 'its baseline' | 'nothing';
  // Of a check: what it says, what its replay may spend, and what its runs spent.
  readonly check: {
    readonly result: string;
    readonly ceiling: number;
    readonly spent: number;
  } | null;
}

const ORIGINALS = ['original_0', 'original_1'];
const COST = 0.5;
// The ceiling the line writes, which the replay shares with a baseline of three attempts to its one.
const WRITTEN = 30;
const BASELINE_ATTEMPTS = 3;

// Both ran to their end and changed something, whatever the judge said of it, and people took a change for the task.
const isComparable = (task: Task): boolean =>
  task.accepted && task.own !== 'breaks off' && task.baseline !== 'breaks off';

const ranAs = (replay: Replay, ends: readonly End[]): Replay => {
  const endOf = (original: string): End =>
    present(ends[ORIGINALS.indexOf(original)]);

  return replayedAs(
    replay,
    (original) => (endOf(original) === 'breaks off' ? 'failed' : 'completed'),
    COST,
    'USD',
    (original) =>
      endOf(original) === 'fails' ? CONCLUDING_VERDICT : REFERENCE_MET,
    (() => {
      let run = 0;
      return () => RunId.of(`${replay.id.value}_run_${run++}`);
    })(),
  );
};

class Compared extends CheckedStation {
  constructor() {
    super(true, ORIGINALS.length);
    this.writes(WRITTEN);
  }

  async asksFor(at: number, change: 'A' | 'B'): Promise<void> {
    const request = { change, pullRequest: at, key: `request-${at}` };

    this.comesToHead(request);
    await this.asks(at, request);
    await this.writesDown(at);
    await this.hears();
  }

  get latest(): ReplayCheck | null {
    return [...this.checks.stored.values()].pop() ?? null;
  }

  replay(which: (replay: Replay) => boolean): Replay {
    return present([...this.memory.replays.values()].find(which));
  }

  runs(replay: Replay, ends: readonly End[]): void {
    this.memory.replays.set(replay.id.value, ranAs(replay, ends));
  }

  // Everyone hears that the runs of the replay are over.
  async concluded(replay: Replay): Promise<void> {
    const pairing = new PairReplayEntries(
      this.memory.replayRepository,
      this.suppliers.insights,
      TRANSACTION,
    );
    const ended = present(this.memory.replays.get(replay.id.value));

    for (const { run } of ended.entries) {
      await pairing.concluded(
        new ReplayEntryConcluded(
          ended.id,
          ended.workspaceId,
          ended.setId,
          present(run),
        ),
      );
    }
  }
}

const begun = async (
  station: Compared,
  owner: History['owner'],
): Promise<{ readonly own: Replay; readonly baseline: Replay }> => {
  if (owner === 'a search') {
    const baseline = aReplay({
      id: 'seed',
      count: ORIGINALS.length,
      baseline: true,
      repeats: BASELINE_ATTEMPTS,
      candidate: candidateOf('live'),
      searchId: SEARCH_ID,
    });
    const own = aReplay({
      id: 'searched',
      count: ORIGINALS.length,
      searchId: SEARCH_ID,
      pairwiseReferenceId: 'seed',
    });

    station.memory.replays.set(baseline.id.value, baseline);
    station.memory.replays.set(own.id.value, own);

    return { own, baseline };
  }
  if (owner === 'a check that found the baseline of another') {
    await station.asksFor(1, 'A');
    station.minutePasses();
  }

  await station.asksFor(2, 'B');

  const check = present(station.latest);
  const own = present(station.memory.replays.get(check.replayId?.value ?? ''));
  const baseline = station.replay((each) => each.baseline);

  return { own, baseline };
};

oracleProperty({
  id: 'replay-comparisons',
  law: {
    statement:
      'The judge sets a change of a search’s replay side by side with its seed’s for the same task once, whichever ended last, if both runs ended by themselves and people accepted a change for the task. For a check nothing is compared: it names the baseline it is measured against all the same, and what it says, may spend and spent is what its runs give.',
    authority:
      "pair-replay-entries.service.spec.ts: 'pairs, from a baseline’s concluded entry, each replay set beside it', 'requests a side-by-side judging only for tasks people accepted a change for' and 'requests nothing for the replay of a check, whichever of the two replays concludes last'. replay-pairing.aggregate.spec.ts: 'requests none outside a search, as for a check, though it keeps the baseline it is measured against'. No one has read the comparisons of a check since its replay page went (SPO-266).",
    limits:
      'What a check keeps of its ceiling for judging is in replay-check-plan.spec.ts, as the judge has no price here. Two tasks, one attempt of each by the replay, and three by a baseline that all end alike, under one rubric. What the judge says of two changes, and what a comparison costs, is in no history. Each history ends once every run did.',
  },
  owns: [
    'src/contexts/replays/domain/aggregates/replay.aggregate.ts#Replay.pairs',
    'src/contexts/replays/domain/aggregates/replay.aggregate.ts#Replay.pairAgainst',
    'src/contexts/replays/application/services/pair-replay-entries.service.ts#PairReplayEntries.concluded',
  ],
  histories: HISTORIES,
  label: ({ owner, last, tasks }) =>
    `${owner}, ${last} end last: ${tasks
      .map(
        (each) =>
          `${each.own} where the baseline ${each.baseline}${each.accepted ? '' : ', not accepted'}`,
      )
      .join('; ')}`,
  model: ({ owner, tasks }): Said => ({
    compared:
      owner === 'a search'
        ? ORIGINALS.filter((_each, at) => isComparable(present(tasks[at])))
        : [],
    measuredAgainst: 'its baseline',
    check:
      owner === 'a search'
        ? null
        : {
            result:
              tasks.filter(
                (each) => each.baseline === 'passes' && each.own !== 'passes',
              ).length > 1
                ? 'failed'
                : 'passed',
            ceiling: WRITTEN / (1 + BASELINE_ATTEMPTS),
            spent: COST * tasks.length,
          },
  }),
  driver: noting(async (history: History, observe) => {
    const station = new Compared();
    const { own, baseline } = await begun(station, history.owner);
    const { insights } = station.suppliers;

    // A check takes only tasks people accepted a change for: what they took back since is not one of them.
    insights.acceptedLater.clear();
    for (const [at, { accepted }] of history.tasks.entries()) {
      if (accepted) {
        insights.accepted.add(present(ORIGINALS[at]));
      }
    }

    station.memory.events.length = 0;

    const ends = [
      { replay: own, as: history.tasks.map((each) => each.own) },
      { replay: baseline, as: history.tasks.map((each) => each.baseline) },
    ];

    // The one that ends first is heard before the other ran.
    for (const { replay, as } of history.last === 'its own runs'
      ? ends.reverse()
      : ends) {
      station.runs(replay, as);
      await station.concluded(replay);
    }

    const ended = present(station.memory.replays.get(own.id.value));
    const check = station.latest;

    observe('said', {
      compared: station.memory.events
        .flatMap((each) =>
          each instanceof ReplaySideBySideJudgingRequested
            ? [each.original.value]
            : [],
        )
        .sort(),
      measuredAgainst: ended.pairwiseReferenceId?.equals(baseline.id)
        ? 'its baseline'
        : 'nothing',
      check: check
        ? {
            result: await station.resultOf(check),
            ceiling: ended.ceiling.amount,
            spent: ended.charged.amount,
          }
        : null,
    } satisfies Said);
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'said',
      'only a search has changes compared',
      seen(observations, 'said'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'a step fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'nothing is said',
      law: 'only a search has changes compared',
      history: { enumerated: 0 },
      corrupt: saying('said', null),
    },
  ],
});

// Whose work a station sends back up the line, and which run of the station it goes back to takes it.
//
//   review, ordered by build's hand-over, passes the task to build   // → a review of build's run
//   review, ordered by a person's words, passes the task to build    // → the person's words, passed on
//   build passes the task to review                                  // → nothing is sent back
import {
  reviewedHandOverOf,
  type StationPass,
} from '@maintenance/domain/services/agent-review';
import {
  passedBackWordsOf,
  sentBackRunOf,
} from '@maintenance/domain/services/sent-back-run';
import type { RunTrigger } from '@maintenance/domain/value-objects/run-trigger';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

// ---- A pass between stations, and the runs before it ----

const LINE = ['spec', 'build', 'review'] as const;

const STATIONS = [...LINE, 'a station off the line'] as const;

type Station = (typeof STATIONS)[number];

type Ordered = 'a request' | 'words' | { readonly handedOverBy: Station };

interface Run {
  readonly at: Station;
  readonly ordered: 'earlier' | 'just before' | 'at that moment';
}

interface History {
  readonly from: Station;
  readonly to: Station;
  readonly by: Ordered;
  readonly runs: readonly Run[];
}

const ORDERED: readonly Ordered[] = [
  'a request',
  'words',
  ...STATIONS.map((handedOverBy) => ({ handedOverBy })),
];

const RUNS: readonly Run[] = (['spec', 'build'] as const).flatMap((at) =>
  (['earlier', 'just before', 'at that moment'] as const).map((ordered) => ({
    at,
    ordered,
  })),
);

const HISTORIES: readonly History[] = STATIONS.flatMap((from) =>
  STATIONS.flatMap((to) =>
    ORDERED.flatMap((by) =>
      sequences(RUNS, 2).map((runs) => ({ from, to, by, runs })),
    ),
  ),
);

interface Expected {
  // The run of the hand-over it reviews.
  readonly reviews: string | null;
  // The note of the words it passes on.
  readonly passesOn: number | null;
  // The run that takes work sent back to the station, by its place.
  readonly takes: number | null;
}

// ---- The model ----

const NOTE = 7;

const BACK: ReadonlySet<string> = new Set([
  'build to spec',
  'review to spec',
  'review to build',
]);

const expectedOf = ({ from, to, by, runs }: History): Expected => {
  const back = BACK.has(`${from} to ${to}`);
  const lastOf = (ordered: Run['ordered']): number =>
    runs
      .map((each) => `${each.at} ${each.ordered}`)
      .lastIndexOf(`${to} ${ordered}`);
  const takes = [lastOf('just before'), lastOf('earlier')].find(
    (each) => each >= 0,
  );

  return {
    reviews:
      back && typeof by === 'object' && by.handedOverBy === to
        ? `run of ${to}`
        : null,
    passesOn: back && by === 'words' ? NOTE : null,
    takes: takes ?? null,
  };
};

// ---- The driver ----

const NOW = Date.parse('2026-12-24T10:00:00.000Z');

const AT = {
  earlier: new Date(NOW - 60_000),
  'just before': new Date(NOW - 1),
  'at that moment': new Date(NOW),
} as const;

const triggerOf = (by: Ordered): RunTrigger => {
  if (by === 'words') {
    return { kind: 'said', notePosition: NOTE };
  }

  return by === 'a request'
    ? { kind: 'request' }
    : {
        kind: 'hand-over',
        runId: RunId.of(`run of ${by.handedOverBy}`),
        stationId: StationId.of(by.handedOverBy),
      };
};

oracleProperty({
  id: 'maintenance-sent-back-work',
  law: {
    statement:
      'Only a pass to a station earlier on the line sends work back; one from or to a station off the line never does. When the run that passes it was ordered by the hand-over of the station it goes back to, it reviews that run’s work. When a person’s words ordered it, it passes those words on. Ordered by anything else, it says nothing of anybody’s work. Work sent back to a station is that of its last run ordered before then, the later one of two at the same moment, or of no run when it had none.',
    authority:
      "agent-review.spec.ts: 'sends back a pass to a station earlier on the line', 'sends nothing back from or to a station off the line', 'reviews the hand-over of the station it sends the work back to', 'relays a request it was ordered on, whatever ran before it', 'does not review a hand-over of another station than the one it sends back to' and 'does not take a pass forward for a review'. sent-back-run.spec.ts: 'is the last run of the station it went back to before it', 'is none when that station never ran before it' and 'are none for a pass forward, or a run not ordered on words'. That the later one of two runs at the same moment takes it is the code’s own.",
    limits:
      'A line of three stations, and at most two runs. What is recorded of the review or the words is in record-corrections.service.spec.ts.',
  },
  owns: [
    'src/contexts/maintenance/domain/services/agent-review.ts#sendsBack',
    'src/contexts/maintenance/domain/services/agent-review.ts#positionOf',
    'src/contexts/maintenance/domain/services/agent-review.ts#reviewsTheHandOver',
    'src/contexts/maintenance/domain/services/agent-review.ts#reviewedHandOverOf',
    'src/contexts/maintenance/domain/services/sent-back-run.ts#passedBackWordsOf',
    'src/contexts/maintenance/domain/services/sent-back-run.ts#sentBackRunOf',
  ],
  histories: HISTORIES,
  label: ({ from, to, by, runs }) =>
    `${from} to ${to}, ordered by ${typeof by === 'string' ? by : `the hand-over of ${by.handedOverBy}`}; runs: ${runs.map((each) => `${each.at} ${each.ordered}`).join(', ')}`,
  model: expectedOf,
  driver: noting(({ from, to, by, runs }, observe) => {
    const line = LINE.map((each) => StationId.of(each));
    const stationPass: StationPass = {
      from: StationId.of(from),
      to: StationId.of(to),
    };
    const ran = runs.map((each) => ({
      stationId: StationId.of(each.at),
      orderedAt: AT[each.ordered],
    }));
    const takes = sentBackRunOf(ran, {
      to: StationId.of(to),
      at: new Date(NOW),
    });

    observe(
      'reviews',
      reviewedHandOverOf(line, stationPass, triggerOf(by))?.runId.value ?? null,
    );
    observe('passes on', passedBackWordsOf(line, stationPass, triggerOf(by)));
    observe('takes', takes && ran.indexOf(takes));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'reviews',
      'the run it reviews',
      seen(observations, 'reviews'),
      expected.reviews,
    ) ??
    differs(
      'passes on',
      'the words it passes on',
      seen(observations, 'passes on'),
      expected.passesOn,
    ) ??
    differs(
      'takes',
      'the run that takes the work',
      seen(observations, 'takes'),
      expected.takes,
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
      name: 'a run that sent nothing back reviews a run',
      law: 'the run it reviews',
      history: { enumerated: 0 },
      corrupt: saying('reviews', 'run of build'),
    },
  ],
});

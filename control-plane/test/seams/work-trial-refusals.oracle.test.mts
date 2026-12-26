// Which runs can be tried again under a changed station, and the first reason why one cannot.
//
//   ended at the station, all that it started from is kept  // → ordered
//   its task was deleted, and its archive is gone           // → task-gone
//   it went on with a person's answer                       // → asked-a-person
//   the same, tried only up to its first ask                // → ordered
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import { TaskNote } from '@work/domain/entities/task-note.entity';
import { NotePosition } from '@work/domain/value-objects/note-position.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';

import { noting, saying, seen } from './histories';
import {
  BUILD,
  factsOf,
  lineWith,
  orderedBefore,
  ORIGINAL,
  requestOf,
  saidOf,
  START,
  type TrialWorld,
  trialsOver,
} from './station-trials';

// What can be wrong, first to last as it is told, and the reason that is given.
const WRONG = [
  { is: 'the run is unknown', reason: 'unknown-run' },
  { is: 'the run is of another workspace', reason: 'unknown-run' },
  { is: 'its order is gone', reason: 'not-a-task-run' },
  { is: 'it worked a chat', reason: 'not-a-task-run' },
  { is: 'it still runs', reason: 'still-running' },
  { is: 'it never said where it started', reason: 'no-starting-point' },
  { is: 'its briefing was not stored', reason: 'no-briefing' },
  { is: 'its task was deleted', reason: 'task-gone' },
  { is: 'its archive is gone', reason: 'archive-gone' },
  { is: 'it went on with an answer', reason: 'asked-a-person' },
  { is: 'the line has no such station', reason: 'not-at-the-station' },
  { is: 'the change does not fit the line', reason: 'candidate-unfit' },
  { is: 'the line lost a repository', reason: 'repository-gone' },
  { is: 'the line has a new repository', reason: 'repository-missing' },
  { is: 'a file is gone', reason: 'attachments-gone' },
  { is: 'the change that people accepted is gone', reason: 'answer-gone' },
  { is: 'no runner starts its harness', reason: 'cannot-start' },
] as const;

type Wrong = (typeof WRONG)[number]['is'];

const ALL: readonly Wrong[] = WRONG.map((each) => each.is);

// Every choice of up to so many of them, in their order.
const choices = (
  of: readonly Wrong[],
  most: number,
): readonly (readonly Wrong[])[] =>
  most === 0
    ? [[]]
    : [
        [],
        ...of.flatMap((first, index) =>
          choices(of.slice(index + 1), most - 1).map((rest) => [
            first,
            ...rest,
          ]),
        ),
      ];

interface History {
  readonly wrong: readonly Wrong[];
  readonly upToItsAsk: boolean;
}

const HISTORIES: readonly History[] = choices(ALL, 4).flatMap((wrong) =>
  [false, true].map((upToItsAsk) => ({ wrong, upToItsAsk })),
);

const noteOf = (
  position: number,
  kind: 'asked' | 'answered' | 'passed',
  voice: Voice,
): TaskNote =>
  TaskNote.of({
    position: NotePosition.of(position),
    station: StationName.of('Build'),
    stationId: BUILD,
    body: TaskNoteBody.of('Oldest first.'),
    at: START,
    voice,
    kind,
  });

const STATION = Voice.station(ORIGINAL);
const PASSED = [noteOf(0, 'passed', STATION)];
const WENT_ON = [
  noteOf(0, 'asked', STATION),
  noteOf(1, 'answered', Voice.person(UserId.of('user_ada'))),
  noteOf(2, 'passed', STATION),
];

const worldOf = (wrong: readonly Wrong[]): TrialWorld => {
  const is = (each: Wrong): boolean => wrong.includes(each);
  const checkouts = [
    'api',
    ...(is('the line lost a repository') ? ['old'] : []),
  ].map((path) => ({
    path,
    commit: 'a'.repeat(40),
  }));

  return {
    facts: is('the run is unknown')
      ? null
      : factsOf({
          workspace: is('the run is of another workspace') ? 'ws_2' : 'ws_1',
          ended: !is('it still runs'),
          startedFrom: is('it never said where it started')
            ? null
            : {
                checkouts,
                ...(is('its archive is gone') && { archiveRestoredFrom: null }),
              },
        }),
    original: is('its order is gone')
      ? null
      : orderedBefore({
          forAChat: is('it worked a chat'),
          briefed: !is('its briefing was not stored'),
        }),
    notes: is('its task was deleted')
      ? null
      : is('it went on with an answer')
        ? WENT_ON
        : PASSED,
    pullRequestAt: new Date(START.getTime() - 60_000),
    live: !is('the line has no such station'),
    candidate: is('the change does not fit the line')
      ? null
      : lineWith({
          repositories: is('the line has a new repository')
            ? ['api', 'docs']
            : ['api'],
          ...(is('no runner starts its harness') && { harness: 'missing' }),
        }),
    filesStored: !is('a file is gone'),
    accepted: !is('the change that people accepted is gone'),
    readyAt: null,
  };
};

const LAWS = {
  said: 'a run is tried only where a trial can start where it did, and hears the first reason why not',
  recorded: 'only a trial that is ordered is recorded',
} as const;

oracleProperty({
  id: 'work-trial-refusals',
  law: {
    statement:
      'A run can be tried when it worked a task of this workspace at a station, has ended, and all that it started from is still kept: its starting point, briefing, task and archive. One that went on with a person’s answer is tried only up to its first ask, and only when that is asked for. The line must still have the station, the change must fit it, and it must check out the same repositories. The files of the briefing and the answer that the trial is told must be there, and a runner must know the harness. Where several of these fail, the first in this order is the reason given, and nothing is recorded.',
    authority:
      "station-trials.service.spec.ts: 'refuses a trial as %s', 'refuses a follow-up whose answer is no longer there, recording nothing' and 'orders a trial of a run that went on with a person’s reply only up to its first ask, when asked to (R10-18)'; trialability.spec.ts and trial-plan.spec.ts. Which reason comes first is the code's own.",
    limits:
      'Up to four things wrong at once. The answer that is told is the change that people accepted; what they said is work-trial-asks.',
  },
  owns: [
    'src/contexts/work/application/services/station-trials.service.ts#StationTrials.order',
    'src/contexts/work/application/services/station-trials.service.ts#StationTrials.ordered',
    'src/contexts/work/application/services/station-trials.service.ts#StationTrials.original',
    'src/contexts/work/domain/services/trialability.ts#trialBlockOf',
    'src/contexts/work/domain/services/trialability.ts#trialInputsBlockOf',
    'src/contexts/work/domain/services/trialability.ts#trialRepositoriesBlockOf',
  ],
  histories: HISTORIES,
  label: ({ wrong, upToItsAsk }) =>
    [
      wrong.join(', ') || 'nothing is wrong',
      ...(upToItsAsk ? ['tried up to its first ask'] : []),
    ].join('; '),
  model: ({ wrong, upToItsAsk }) => {
    const first = WRONG.find(
      ({ is }) =>
        wrong.includes(is) &&
        !(upToItsAsk && is === 'it went on with an answer'),
    );

    return first === undefined
      ? { said: 'ordered', recorded: ['run_2'] }
      : { said: first.reason, recorded: [] };
  },
  driver: noting<History>(async ({ wrong, upToItsAsk }, observe) => {
    const world = worldOf(wrong);
    const { trials, recorded } = trialsOver(() => world);
    const ordering = await trials.order(
      requestOf('run_2', { followUp: 'accepted', upToItsAsk }),
    );

    observe('said', saidOf(ordering));
    observe(
      'recorded',
      [...recorded.values()].map((each) => each.id.value),
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs('said', LAWS.said, seen(observations, 'said'), expected.said) ??
    differs(
      'recorded',
      LAWS.recorded,
      seen(observations, 'recorded'),
      expected.recorded,
    ) ??
    pass,
  calibrations: [
    {
      name: 'a run with nothing wrong is refused',
      law: LAWS.said,
      history: { enumerated: 0 },
      corrupt: saying('said', 'archive-gone'),
    },
    {
      name: 'an ordered trial is not recorded',
      law: LAWS.recorded,
      history: { enumerated: 0 },
      corrupt: saying('recorded', []),
    },
  ],
});

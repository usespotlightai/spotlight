// Whether work that came back to its station counts against the run that did it.
//
//   the base moved under it, and nobody found a mistake in it     // → excused
//   one of two send-backs is the fault of the run                 // → not excused
//   the team took its send-back back                              // → excused
//   a review that nobody read yet                                 // → neither excused nor at fault
import { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import {
  faultedAtOf,
  sendBackCausesOf,
} from '@maintenance/domain/services/send-back-causes';
import {
  NOT_A_PATTERN,
  patternClassification,
} from '@maintenance/domain/value-objects/correction-classification.vo';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { CorrectionPair } from '@maintenance/domain/value-objects/correction-pair.vo';
import type { CorrectionSource } from '@maintenance/domain/value-objects/correction-source';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

// ---- The corrections of two runs ----

const SOURCES = [
  'message',
  'sent-back',
  'held',
  'review-comment',
  'agent-review',
  'push',
  'revert',
] as const satisfies readonly CorrectionSource[];

const CAUSES = [
  'the run',
  'the base moved',
  'a stop outside the station',
  'none: the team took it back',
] as const;

const READ = ['not yet', 'a mistake', 'no mistake'] as const;

interface Corrected {
  readonly source: (typeof SOURCES)[number];
  readonly cause: (typeof CAUSES)[number];
  // What sorting found in its words.
  readonly found: (typeof READ)[number];
}

interface History {
  readonly first: Corrected;
  readonly second: (Corrected & { readonly on: 'it' | 'another run' }) | null;
  // Whether Spotlight reads the later one first.
  readonly laterFirst: boolean;
}

// A stop outside the station, or the team that took it back, explains all of it, so its words are not read. Work that moved under the run may not explain all of them.
const CORRECTED: readonly Corrected[] = SOURCES.flatMap((source) =>
  CAUSES.flatMap((cause) =>
    READ.filter(
      (found) =>
        cause === 'the run' ||
        cause === 'the base moved' ||
        found === 'not yet',
    ).map((found) => ({ source, cause, found })),
  ),
);

const HISTORIES: readonly History[] = [
  ...CORRECTED.map((first) => ({ first, second: null, laterFirst: false })),
  ...CORRECTED.flatMap((first) =>
    CORRECTED.flatMap((second) => [
      { first, second: { ...second, on: 'it' as const }, laterFirst: false },
      { first, second: { ...second, on: 'it' as const }, laterFirst: true },
      {
        first,
        second: { ...second, on: 'another run' as const },
        laterFirst: false,
      },
    ]),
  ),
];

// ---- The model ----

interface Answer {
  readonly excusedBy: string | null;
  // Minutes after the run ended; null when nothing is its fault.
  readonly atFaultAfter: number | null;
}

const WORDS: readonly string[] = ['message', 'review-comment', 'agent-review'];

const RETURNS_THE_WORK: readonly string[] = [
  'sent-back',
  'held',
  'review-comment',
  'agent-review',
];

const isFault = ({ source, cause, found }: Corrected): boolean => {
  // An act of a person says it by itself; words must be read.
  const byItself = cause === 'the run' && !WORDS.includes(source);

  return byItself || found === 'a mistake';
};

const answerOn = (
  corrections: readonly (Corrected & { readonly minute: number })[],
): Answer => {
  const returns = corrections.filter(({ source }) =>
    RETURNS_THE_WORK.includes(source),
  );
  const causes = returns.map(({ cause }) => cause);
  const faultsAt = corrections.filter(isFault).map(({ minute }) => minute);
  const excused = causes.length > 0 && !causes.includes('the run');

  return {
    excusedBy: !excused
      ? null
      : causes.includes('the base moved')
        ? 'base-moved'
        : // The first one read.
          causes[0] === 'a stop outside the station'
          ? 'infrastructure-stop'
          : 'retracted',
    atFaultAfter: faultsAt.length === 0 ? null : Math.min(...faultsAt),
  };
};

interface Expected {
  readonly it: Answer;
  readonly other: Answer;
}

const readIn = ({ first, second, laterFirst }: History) => {
  const read = [
    { ...first, on: 'it' as const, minute: 1 },
    ...(second ? [{ ...second, minute: 2 }] : []),
  ];

  return laterFirst ? read.reverse() : read;
};

const expectedOf = (history: History): Expected => {
  const read = readIn(history);

  return {
    it: answerOn(read.filter(({ on }) => on === 'it')),
    other: answerOn(read.filter(({ on }) => on === 'another run')),
  };
};

// ---- The driver ----

const ENDED = Date.parse('2026-12-01T10:00:00.000Z');

const MINUTE_MS = 60_000;

const MISTAKE = patternClassification({
  key: 'drops-a-column',
  summary: 'It drops a column that the code still reads.',
  type: 'codebase',
});

const correctionOf = (
  { source, cause, found }: Corrected,
  run: string,
  minute: number,
): Correction => {
  const at = new Date(ENDED + minute * MINUTE_MS);
  const noted = Correction.noted({
    id: CorrectionId.of(`correction_${minute}`),
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    lineId: LineId.of('line_1'),
    stationId: StationId.of('station_build'),
    taskId: TaskId.of('task_1'),
    runId: RunId.of(run),
    source,
    key: `key:${minute}`,
    text: source === 'push' ? null : 'Look at this again.',
    reverted:
      source === 'revert'
        ? PullRequestUrl.of('https://github.com/acme/api/pull/155')
        : null,
    place: null,
    pair:
      source === 'push'
        ? CorrectionPair.of({
            repository: Repository.of('acme/api'),
            before: 'aaaaaaa1111111',
            after: 'bbbbbbb2222222',
          })
        : null,
    reviewedHead: null,
    notePosition: null,
    author: null,
    at,
  });
  const caused = {
    'the run': () => noted,
    'the base moved': () => noted.causedOutside('base-moved'),
    'a stop outside the station': () =>
      noted.causedOutside('infrastructure-stop'),
    'none: the team took it back': () =>
      noted.retractedBy(UserId.of('user_1'), at),
  }[cause]();

  return found === 'not yet'
    ? caused
    : caused.classifiedAs(found === 'a mistake' ? MISTAKE : NOT_A_PATTERN);
};

const RUNS = { it: 'run_1', 'another run': 'run_2' } as const;

const answered = (history: History): Expected => {
  const corrections = readIn(history).map(({ on, minute, ...each }) =>
    correctionOf(each, RUNS[on], minute),
  );
  const causes = sendBackCausesOf(corrections);
  const faulted = faultedAtOf(corrections);
  const on = (run: string): Answer => {
    const at = faulted.get(run);

    return {
      excusedBy: causes.get(run) ?? null,
      atFaultAfter: at ? (at.getTime() - ENDED) / MINUTE_MS : null,
    };
  };

  return { it: on(RUNS.it), other: on(RUNS['another run']) };
};

const textOf = ({ source, cause, found }: Corrected): string =>
  `${source}, caused by ${cause}, found in it: ${found}`;

oracleProperty({
  id: 'maintenance-excused-send-backs',
  law: {
    statement:
      'Work that came back to its station is no failure of its run when every send-back, hold and review of that run has a cause outside its work: the base moved, the run was stopped outside the station, or the team took the correction back. When the base moved for one of them, that is the cause it names, else that of the first one read. A run is at fault from the first correction that shows a mistake: an act of a person does so by itself, unless its cause lies outside; words, and what has a cause outside, only once a mistake was found in them. What is said of one run changes nothing for another.',
    authority:
      "send-back-causes.spec.ts: 'excuses a run whose every send-back the base moved under, the team retracted, or a stop outside the station caused', 'keeps a run failed when a send-back of it has a finding of its own, and leaves out runs no send-back corrected' and 'names each run a review or send-back faults, by its earliest such correction, and no run whose only correction had an outside cause or named no mistake'. That the first one read gives the cause when the base moved for none is the code’s own.",
    limits:
      'At most two corrections of a run. How a cause outside is found is in the oracle maintenance-moved-base and in outside-cause.spec.ts.',
  },
  owns: [
    'src/contexts/maintenance/domain/services/send-back-causes.ts#sendBackCausesOf',
    'src/contexts/maintenance/domain/services/send-back-causes.ts#faultedAtOf',
    'src/contexts/maintenance/domain/services/send-back-causes.ts#excusing',
    'src/contexts/maintenance/domain/aggregates/correction.aggregate.ts#Correction.faultsItsRun',
  ],
  histories: HISTORIES,
  label: ({ first, second, laterFirst }) =>
    `${textOf(first)}${second ? `; then on ${second.on}: ${textOf(second)}` : ''}${laterFirst ? '; the later one read first' : ''}`,
  model: expectedOf,
  driver: noting((history, observe) => {
    observe('runs', answered(history));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'runs',
      'what excuses each run, and from when it is at fault',
      seen(observations, 'runs'),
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
      name: 'no run is known',
      law: 'what excuses each run, and from when it is at fault',
      history: { enumerated: 0 },
      corrupt: saying('runs', null),
    },
  ],
});

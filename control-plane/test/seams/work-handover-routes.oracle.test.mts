// Where a task goes by what its run hands over: on to a station, to a person, or to its end.
//
//   at triage, hands over to Spec            // → passes on to Spec
//   at triage, hands over as done            // → a person, as the line does not end there; its note stands under that
//   at triage, stopped, had said spec        // → a person
//   at spec, done, claims tests it never ran // → done, with what Spotlight found under the note
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { LineName } from '@shared-kernel/domain/value-objects/line-name.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import { unbackedNotice } from '@work/domain/services/claimed-checks';
import { HandoverFor } from '@work/domain/services/handover-for';
import { Attachment } from '@work/domain/value-objects/attachment.vo';
import { Handover } from '@work/domain/value-objects/handover.vo';
import {
  lineMapOf,
  routesOf,
  stationOf,
} from '@work/domain/value-objects/line-map.fake-spec';
import type { ResolvedHandover } from '@work/domain/value-objects/resolved-handover.vo';
import { RunResult } from '@work/domain/value-objects/run-result.vo';

import { noting, saying, seen } from './histories';

// Where work passes to from each station that runs. The line ends at Spec.
const PASSES: Readonly<Record<string, readonly string[]>> = {
  triage: ['spec'],
  spec: ['triage'],
  'code-review': [],
};
const ENDS_AT = 'spec';
const STATIONS = ['backlog', 'triage', 'spec', 'code-review', 'completed'];

const LINE = lineMapOf({
  id: LineId.of('line_1'),
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
  key: LineKey.of('delivery'),
  name: LineName.of('Delivery'),
  stations: STATIONS.map((key, position) =>
    stationOf({
      id: StationId.of(`station_${key}`),
      key: StationKey.of(key),
      // Never the key, so that a name does not pass for one.
      name: StationName.of(`Desk ${position}`),
      position,
      kind: key === 'backlog' || key === 'completed' ? key : 'work',
      harness: key in PASSES ? HarnessId.of('dev') : undefined,
      routes: routesOf({
        stations: (key in PASSES ? PASSES[key] : []).map((each) =>
          StationId.of(`station_${each}`),
        ),
        ends: key === ENDS_AT,
      }),
    }),
  ),
});

const SHOT = Attachment.of({
  id: 'file_1',
  name: 'light.png',
  contentType: 'image/png',
  size: 3,
});

const FAILURES = [
  'exited',
  'refused',
  'unfetched',
  'credential-rejected',
  'secrets-not-allowed',
  'usage-limited',
  'runner-lost',
] as const;

const NOTE = 'Tests pass.';
const LAST_WORDS = 'I looked at the queue.';
const NOTICE = unbackedNotice([{ claim: 'tests', why: 'not-run' }]) ?? '';

const NEXT = [
  '',
  ' Review ',
  'done',
  'DONE',
  ...STATIONS,
  'SPEC',
  'desk 2',
  'nowhere',
] as const;

interface HandedOver {
  readonly next: (typeof NEXT)[number];
  readonly note: string;
  readonly suggest: string;
}

interface History {
  readonly at: string;
  readonly onALine: boolean;
  readonly ended: 'well' | 'stopped' | (typeof FAILURES)[number];
  readonly handed: HandedOver | null;
  readonly saysLast: boolean;
  readonly unbacked: boolean;
  // A person asked the run to stop, but it had handed over by then.
  readonly stopRequested: boolean;
}

const HANDED: readonly HandedOver[] = NEXT.flatMap((next) =>
  ['', NOTE].flatMap((note) =>
    ['', 'done', 'spec'].map((suggest) => ({ next, note, suggest })),
  ),
);

const HISTORIES: readonly History[] = Object.keys(PASSES).flatMap((at) =>
  [true, false].flatMap((onALine) =>
    [false, true].flatMap((unbacked): History[] =>
      [false, true].flatMap((stopRequested): History[] => {
        const place = { at, onALine, unbacked, stopRequested };

        return [
          ...HANDED.map((handed) => ({
            ...place,
            ended: 'well' as const,
            handed,
            saysLast: false,
          })),
          ...[false, true].map((saysLast) => ({
            ...place,
            ended: 'well' as const,
            handed: null,
            saysLast,
          })),
          ...(['stopped', ...FAILURES] as const).flatMap((ended) =>
            [null, ...HANDED.filter((each) => each.suggest === '')].map(
              (handed) => ({ ...place, ended, handed, saysLast: true }),
            ),
          ),
        ];
      }),
    ),
  ),
);

interface Expected {
  readonly goes: 'to a person' | 'is done' | `to ${string}`;
  readonly asked: boolean;
  readonly suggestsClosing: boolean;
  readonly failure: string | null;
  readonly files: number;
  // Whose words the note gives, with what Spotlight found under them.
  readonly words: 'the run' | 'Spotlight' | 'both';
  readonly notice: boolean;
  readonly account: 'the run' | 'the run, and what Spotlight found' | 'other';
  // It is known of what comes of the run that a person stopped it.
  readonly stopped: boolean;
}

const wordOf = ({ next }: HandedOver): string => next.trim().toLowerCase();

const wayOf = (
  { at, onALine, handed }: History,
  word: string,
): Expected['goes'] => {
  if (!onALine || handed === null) {
    return 'to a person';
  }
  if (word === 'done') {
    return at === ENDS_AT ? 'is done' : 'to a person';
  }

  return PASSES[at].includes(word) ? `to ${word}` : 'to a person';
};

const shownOf = (resolved: ResolvedHandover, history: History): Expected => {
  const said = history.handed?.note ?? (history.saysLast ? LAST_WORDS : '');
  const own = resolved.body.value.slice(
    0,
    resolved.notice === undefined ? undefined : -(resolved.notice.length + 2),
  );
  const account = resolved.account?.value ?? '';

  return {
    goes:
      resolved.kind === 'pass'
        ? `to ${resolved.stationId.value.replace('station_', '')}`
        : resolved.kind === 'done'
          ? 'is done'
          : 'to a person',
    asked: resolved.kind === 'review' && resolved.asked,
    suggestsClosing: resolved.kind === 'review' && resolved.suggestsClosing,
    failure:
      resolved.kind === 'review' ? (resolved.failure?.code ?? null) : null,
    files: resolved.attachments.length,
    words:
      said !== '' && own === said
        ? 'the run'
        : said !== '' && own.endsWith(said)
          ? 'both'
          : 'Spotlight',
    notice:
      resolved.notice === NOTICE &&
      resolved.body.value.endsWith(`\n\n${NOTICE}`),
    account:
      said !== '' && account === said
        ? 'the run'
        : said !== '' && account === `${said}\n\n${NOTICE}`
          ? 'the run, and what Spotlight found'
          : 'other',
    stopped: resolved.stopped ?? false,
  };
};

oracleProperty({
  id: 'work-handover-routes',
  law: {
    statement:
      'A task goes on to the station that its run names by its key, in any case, if the line passes work there, and it is done if the run says so where the line ends. In every other case it goes to a person: a person asked the run to stop though it named the next station, the run asked for one or named nothing, named what the line does not offer, was stopped, failed or handed nothing over. Only a person that the run asked for itself counts as asked, which a hand-over with an empty `next` does too, and only then does its suggestion to close the task count. Whatever comes of the run, it is kept with it that a person stopped it or asked it to stop. The note gives the words of the run where its hand-over is followed, and Spotlight’s own with those of the run under them where it is not; the words that a run said last stand under Spotlight’s own too. The files that the run attached come along. What Spotlight could not confirm stands under the note of each run that ended well, and a next station reads it too. A run that failed keeps its failure.',
    authority:
      "handover-for.spec.ts: 'passes the task to the station the run named by its key', 'does not take a station’s display name for its key', 'will not pass a task where work does not pass to from where it is', 'does not count a handover it could not follow as the run asking', 'hands a stopped run back to a person, whatever it handed over', 'keeps the files where the run named a station it cannot pass to', 'shows the run’s note behind the reason where it cannot go where the run said' and 'adds what the run’s commands do not back under its note, for a person and the next station alike (R8-23)'. The way out that a run is offered is LineMap.optionsFrom.",
    limits:
      'One line of five stations. The sentences that Spotlight writes are checked by the unit tests, not here. Which claims are not backed is given. What happens to a done hand-over before the task finishes, also after a stop, is work-handover-ends.',
  },
  owns: [
    'src/contexts/work/domain/services/handover-for.ts#after',
    'src/contexts/work/domain/services/handover-for.ts#resolve',
    'src/contexts/work/domain/services/handover-for.ts#outcome',
    'src/contexts/work/domain/services/handover-for.ts#stopped',
    'src/contexts/work/domain/value-objects/line-map.vo.ts#LineMap.passDenial',
    'src/contexts/work/domain/value-objects/line-map.vo.ts#LineMap.optionsFrom',
  ],
  histories: HISTORIES,
  label: ({ at, onALine, ended, handed, saysLast, unbacked, stopRequested }) =>
    [
      onALine ? `at ${at}` : `at ${at}, on no line`,
      `ended ${ended}`,
      handed
        ? `hands over "${handed.next}"${handed.note && ' with a note'}${handed.suggest && `, suggests ${handed.suggest}`}`
        : `hands nothing over${saysLast ? ', says something last' : ''}`,
      ...(unbacked ? ['claims tests that it never ran'] : []),
      ...(stopRequested ? ['asked to stop'] : []),
    ].join('; '),
  model: (history): Expected => {
    const { ended, handed, saysLast, unbacked, stopRequested } = history;
    const stopped = stopRequested || ended === 'stopped';

    if (ended !== 'well') {
      return {
        goes: 'to a person',
        asked: false,
        suggestsClosing: false,
        failure: ended === 'stopped' ? null : ended,
        files: 0,
        words: 'Spotlight',
        notice: false,
        account: 'other',
        stopped,
      };
    }
    if (handed === null) {
      return {
        goes: 'to a person',
        asked: false,
        suggestsClosing: false,
        failure: null,
        files: 0,
        words: saysLast ? 'both' : 'Spotlight',
        notice: unbacked,
        account: saysLast ? 'the run' : 'other',
        stopped,
      };
    }
    const word = wordOf(handed);
    const asked = word === '' || word === 'review';
    const way = asked ? 'to a person' : wayOf(history, word);
    // One that is done is kept open later, once nothing else keeps it so.
    const goes = stopRequested && way !== 'is done' ? 'to a person' : way;
    const followed = asked || goes !== 'to a person';
    const passes = goes !== 'to a person' && goes !== 'is done';

    return {
      goes,
      asked,
      suggestsClosing: asked && handed.suggest === 'done',
      failure: null,
      files: 1,
      words: handed.note === '' ? 'Spotlight' : followed ? 'the run' : 'both',
      notice: unbacked,
      account:
        handed.note === ''
          ? 'other'
          : passes && unbacked
            ? 'the run, and what Spotlight found'
            : 'the run',
      stopped,
    };
  },
  driver: noting((history, observe) => {
    const { at, onALine, ended, handed, saysLast, unbacked, stopRequested } =
      history;
    const failure = ended === 'well' || ended === 'stopped' ? null : ended;
    const currentStation = StationId.of(`station_${at}`);
    const resolved = HandoverFor.after({
      outcome: RunResult.of({
        exitCode: failure ? 1 : 0,
        failure,
        message: failure ? 'The queue is gone.' : null,
        stopped: ended === 'stopped',
      }),
      handover: handed && Handover.of({ ...handed, attachments: [SHOT] }),
      line: onALine ? LINE : null,
      currentStation,
      lastWords: saysLast ? LAST_WORDS : null,
      unbacked: unbacked ? [{ claim: 'tests', why: 'not-run' }] : [],
      stopRequested,
    });

    observe('resolved', shownOf(resolved, history));
    // The run was offered this way out exactly if the task takes it.
    observe(
      'offered',
      handed === null ||
        ended !== 'well' ||
        !onALine ||
        LINE.optionsFrom(currentStation).some(
          (each) => each.word === (wordOf(handed) || 'review'),
        ),
    );
  }),
  check: (history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'resolved',
      'the task goes where the line lets its run send it',
      seen(observations, 'resolved'),
      expected,
    ) ??
    (history.ended === 'well' && history.handed !== null && history.onALine
      ? differs(
          'offered',
          'a run is offered each way that is followed, and no other',
          seen(observations, 'offered'),
          expected.asked ||
            wayOf(history, wordOf(history.handed)) !== 'to a person',
        )
      : null) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'a way that was not offered is followed',
      law: 'a run is offered each way that is followed, and no other',
      history: { enumerated: 0 },
      corrupt: saying('offered', false),
    },
  ],
});

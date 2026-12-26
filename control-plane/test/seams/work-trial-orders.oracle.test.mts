// What a trial is ordered with: where the original started, and no more tools than can change nothing.
//
//   the station has linear.comment and sentry.latest  // → enabled sentry.latest, left out linear.comment
//   pull-request, the task had none open before       // → a stand-in, and done waits for it as it did live
//   the archive is in the store pando-eu              // → placed where that store is
//   told what people accepted                         // → the briefing ends with that change
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkingCopyStoreName } from '@shared-kernel/domain/value-objects/working-copy-names.vo';
import { WorkingCopyRequirement } from '@shared-kernel/domain/value-objects/working-copy-requirement.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import type { TrialOrdering } from '@work/application/ports/station-trials.port';
import { TaskNote } from '@work/domain/entities/task-note.entity';
import { NotePosition } from '@work/domain/value-objects/note-position.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';

import { noting, saying, seen } from './histories';
import {
  BUILD,
  CHANGES_MORE,
  factsOf,
  lineWith,
  orderedBefore,
  ORIGINAL,
  requestOf,
  START,
  trialsOver,
} from './station-trials';

const minutesAfter = (minutes: number) =>
  new Date(START.getTime() + minutes * 60_000);
const READY = minutesAfter(1);
// It is ordered an hour after the start: a pull request can have come in between.
const PULL_REQUESTS = {
  none: null,
  before: minutesAfter(-1),
  'since then': minutesAfter(30),
} as const;

// Whether a trial may use each tool: only one that reads and asks nobody, or one that its runner stands in for.
const TOOLS = {
  'linear.comment': 'left out',
  'sentry.latest': 'enabled',
  'sentry.issue': 'left out',
  'pull-request': 'stands in',
  'open-tasks': 'left out',
  'github.unknown': 'not declared',
} as const;

type ToolNamed = keyof typeof TOOLS;

const ALL: readonly ToolNamed[] = [
  'linear.comment',
  'sentry.latest',
  'sentry.issue',
  'pull-request',
  'open-tasks',
  'github.unknown',
];

const subsets = (of: readonly ToolNamed[]): readonly (readonly ToolNamed[])[] =>
  of.reduce<readonly (readonly ToolNamed[])[]>(
    (all, tool) => [...all, ...all.map((each) => [...each, tool])],
    [[]],
  );

const MARKS: readonly (readonly ToolNamed[])[] = [
  [],
  ['sentry.latest'],
  ['sentry.issue', 'sentry.latest'],
  ['linear.comment', 'pull-request'],
];
const ARCHIVES = ['none', 'at Spotlight', 'in pando-eu'] as const;
const REVIEWING = [null, 'docs'] as const;
const TOLD = [null, 'accepted', 'sent-back'] as const;
const BOTH = [false, true] as const;

interface History {
  readonly station: readonly ToolNamed[];
  readonly marks: readonly ToolNamed[];
  readonly pullRequest: keyof typeof PULL_REQUESTS;
  readonly archive: (typeof ARCHIVES)[number];
  readonly reviewing: (typeof REVIEWING)[number];
  readonly base: boolean;
  readonly ready: boolean;
  readonly told: (typeof TOLD)[number];
  readonly toShip: boolean;
  readonly ends: boolean;
  readonly changesMore: boolean;
}

const PLAIN: History = {
  station: ['sentry.latest', 'pull-request'],
  marks: [],
  pullRequest: 'none',
  archive: 'at Spotlight',
  reviewing: null,
  base: true,
  ready: true,
  told: null,
  toShip: true,
  ends: false,
  changesMore: false,
};

const HISTORIES: readonly History[] = [
  ...subsets(ALL).flatMap((station) =>
    MARKS.flatMap((marks) =>
      (['none', 'before', 'since then'] as const).map((pullRequest) => ({
        ...PLAIN,
        station,
        marks,
        pullRequest,
      })),
    ),
  ),
  ...BOTH.flatMap((toShip) => BOTH.map((ends) => ({ ...PLAIN, toShip, ends }))),
  ...REVIEWING.map((reviewing) => ({
    ...PLAIN,
    reviewing,
    changesMore: true,
  })),
  ...ARCHIVES.flatMap((archive) =>
    REVIEWING.flatMap((reviewing) =>
      BOTH.flatMap((base) =>
        BOTH.flatMap((ready) =>
          TOLD.map((told) => ({
            ...PLAIN,
            archive,
            reviewing,
            base,
            ready,
            told,
          })),
        ),
      ),
    ),
  ),
];

const COMMITS = { api: 'a'.repeat(40), docs: 'd'.repeat(40) } as const;
const BASE = 'b'.repeat(40);

const noteOf = (position: number, body: string, voice: Voice): TaskNote =>
  TaskNote.of({
    position: NotePosition.of(position),
    station: StationName.of('Build'),
    stationId: BUILD,
    body: TaskNoteBody.of(body),
    at: START,
    voice,
    kind: position === 0 ? 'passed' : 'message',
  });

const NOTES = [
  noteOf(0, 'Done.', Voice.station(ORIGINAL)),
  noteOf(1, 'Drain oldest first.', Voice.person(UserId.of('user_ada'))),
];

const checkedOutBy = ({ reviewing }: History): readonly ('api' | 'docs')[] =>
  reviewing === null ? ['api', 'docs'] : [reviewing];

const statedBy = (ordering: TrialOrdering) => {
  if (ordering.outcome !== 'ordered') {
    return { refused: ordering.reason };
  }
  const { order } = ordering;
  const { spec } = order;
  const briefing = spec.briefing;

  return {
    start: {
      checkouts: ordering.checkouts.map((each) => ({ ...each })),
      refs: (spec.checkouts ?? []).map((each) => each.ref ?? null),
      restore: order.restore?.archive ?? null,
      store: order.placement.workingCopies,
      asOf: ordering.asOf?.toISOString() ?? null,
      priority: order.priority,
    },
    tools: {
      enabled: (spec.manifest ?? []).map((each) => each.name),
      standIns: (spec.manifest ?? [])
        .filter((each) => each.standIn)
        .map((each) => each.name),
      leftOut: [...ordering.blockedTools],
      owesPullRequest: spec.handover.owesPullRequest ?? false,
      secrets: spec.injectedSecrets ?? null,
      catalog: spec.catalog ?? null,
    },
    movesOnAfter: [...ordering.movesOnAfter],
    told: {
      accepted: briefing.includes('+drain(oldestFirst)'),
      sentBack: briefing.includes('> Drain oldest first.'),
    },
  };
};

const LAWS = {
  first: 'a trial starts where its original did, and can change nothing',
  again: 'the same order again is answered with the order that was stored',
} as const;

oracleProperty({
  id: 'work-trial-orders',
  law: {
    statement:
      'A trial checks out what the original checked out, the repository under review alone where it reviewed one, at the same commits, with the base branch where the original saw it. It restores the same archive, in the store that keeps it, and sees its remotes as they were when the original’s runner was ready, or else when it started. It runs behind all other work. Where the change that is tried has repositories or memories of its own, it is tried with these. Of the tools of the station and of the original’s marks it gets those that only read and ask nobody; the pull-request tool gets a stand-in, and done waits for it where the task had none open when the original started. It names every other tool that it leaves out, and gets no secrets. It says which hand-overs move its work on: to a station that the line passes work to, or to the end where the line ends there. It is told the change that people accepted, or what they said, only when that is asked for. The same order again gets the same answer.',
    authority:
      "station-trials.service.spec.ts: 'sends a trial to the store its archive is in, not where the line keeps working copies now', 'orders a trial of the run under the candidate, starting where the run started', 'orders the trial against its remotes as they were when the run started by the runner’s clock, which git’s commit times are on, not the control plane’s (R11-P3-53)', 'orders the trial to serve the base branch where the run saw it start', 'enables the integration tools of the station and of its original’s marks that change nothing, and briefs the agent on them', 'names the tools of the station that the trial leaves out, also when it reads the trial back', 'keeps the pull-request tool for its runner to stand in for, and holds done to it where the task had no pull request when the original started (R11-P1-90)' and 'briefs a trial of the follow-up with the change people accepted, or with what they said when they sent the run back'.",
    limits:
      'Two repositories and six tools. The tools, the ways on and the start vary apart, not together. The ledger is kept in memory: that an order is stored and read back whole is not checked. The text of the briefing, the profile, the memories, the name of its trace and the fingerprint are checked by the unit tests. A tool that no integration declares is neither enabled nor named.',
  },
  owns: [
    'src/contexts/work/application/services/station-trials.service.ts#StationTrials.ordered',
    'src/contexts/work/application/services/station-trials.service.ts#StationTrials.remoteAsOf',
    'src/contexts/work/application/services/station-trials.service.ts#StationTrials.followUp',
    'src/contexts/work/domain/services/trial-plan.ts#trialPlanFor',
    'src/contexts/work/domain/services/enabled-for-run.ts#toolsForATrial',
    'src/contexts/work/domain/services/enabled-for-run.ts#toolsBlockedInATrial',
  ],
  histories: HISTORIES,
  label: (history) =>
    [
      `the station has ${history.station.join(', ') || 'no tools'}`,
      `the marks have ${history.marks.join(', ') || 'none'}`,
      `pull request: ${history.pullRequest}`,
      `archive ${history.archive}`,
      `reviews ${history.reviewing ?? 'nothing'}`,
      history.base ? 'base recorded' : 'no base recorded',
      history.ready ? 'the journal says when it was ready' : 'no journal',
      `told ${history.told ?? 'nothing'}`,
      `work goes ${[...(history.toShip ? ['to Ship'] : []), ...(history.ends ? ['to its end'] : [])].join(' and ') || 'nowhere'}`,
      ...(history.changesMore
        ? ['the change has repositories and memories']
        : []),
    ].join('; '),
  model: (history) => {
    const tools = [...new Set([...history.station, ...history.marks])];
    const that = (is: (typeof TOOLS)[ToolNamed]) =>
      tools.filter((each) => TOOLS[each] === is);
    const standIns = that('stands in');
    const checkedOut = checkedOutBy(history);
    const expected = {
      start: {
        checkouts: checkedOut.map((path) => ({
          path,
          repository: `acme/${path}`,
          commit: COMMITS[path],
          ...(history.base && { base: BASE }),
        })),
        refs: checkedOut.map((path) => COMMITS[path]),
        restore: history.archive === 'none' ? null : 'archive_1',
        store:
          history.archive === 'in pando-eu'
            ? { kind: 'store', store: 'pando-eu' }
            : { kind: 'spotlight' },
        asOf: (history.ready ? READY : START).toISOString(),
        priority: -1,
      },
      tools: {
        enabled: tools.filter((each) =>
          ['enabled', 'stands in'].includes(TOOLS[each]),
        ),
        standIns,
        leftOut: that('left out'),
        owesPullRequest:
          history.station.includes('pull-request') &&
          history.pullRequest !== 'before',
        secrets: null,
        catalog: null,
      },
      movesOnAfter: [
        ...(history.toShip ? ['ship'] : []),
        ...(history.ends ? ['done'] : []),
      ],
      told: {
        accepted: history.told === 'accepted',
        sentBack: history.told === 'sent-back',
      },
    };

    return { first: expected, again: expected };
  },
  driver: noting<History>(async (history, observe) => {
    const { trials } = trialsOver(() => ({
      facts: factsOf({
        startedFrom: {
          archiveId: history.archive === 'none' ? null : 'archive_1',
          archiveRestoredFrom:
            history.archive === 'none'
              ? null
              : history.archive === 'at Spotlight'
                ? WorkingCopyRequirement.spotlight()
                : WorkingCopyRequirement.in(
                    WorkingCopyStoreName.of('pando-eu'),
                  ),
          checkouts: checkedOutBy(history).map((path) => ({
            path,
            commit: COMMITS[path],
            ...(history.base && { base: BASE }),
          })),
        },
      }),
      original: orderedBefore({
        reviewing: history.reviewing,
        toolsOnMarks: history.marks,
      }),
      notes: NOTES,
      pullRequestAt: PULL_REQUESTS[history.pullRequest],
      live: true,
      candidate: lineWith({
        repositories: ['api', 'docs'],
        tools: history.station,
        ways: { toShip: history.toShip, ends: history.ends },
      }),
      changesMore: history.changesMore,
      filesStored: true,
      accepted: true,
      readyAt: history.ready ? READY : null,
    }));
    const request = requestOf('run_2', {
      followUp: history.told,
      ...(history.changesMore && CHANGES_MORE),
    });

    observe('first', statedBy(await trials.order(request)));
    observe('again', statedBy(await trials.order(request)));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs('first', LAWS.first, seen(observations, 'first'), expected.first) ??
    differs('again', LAWS.again, seen(observations, 'again'), expected.again) ??
    pass,
  calibrations: [
    {
      name: 'a trial is refused',
      law: LAWS.first,
      history: { enumerated: 0 },
      corrupt: saying('first', { refused: 'cannot-start' }),
    },
    {
      name: 'the same order again is refused',
      law: LAWS.again,
      history: { enumerated: 0 },
      corrupt: saying('again', { refused: 'cannot-start' }),
    },
  ],
});

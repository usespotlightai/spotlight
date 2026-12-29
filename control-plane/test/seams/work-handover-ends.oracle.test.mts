// Whether a task finishes when its run hands it over as done, by its pull requests and the checks on their heads.
//
//   api merged                                 // → finished
//   api closed, opened again as another, open  // → finished
//   api closed                                 // → a person: it was closed without merging
//   api open and its checks fail               // → a person: they fail
//   api open, Spotlight cannot read its checks // → a person, who can close the task
import { firstOf, itemAt } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { LineName } from '@shared-kernel/domain/value-objects/line-name.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import type { TaskPlacementsPort } from '@work/application/ports/task-placements.port';
import type { TaskDispatching } from '@work/application/services/dispatch-task.service';
import { RunRouting } from '@work/application/services/run-routing.service';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { PULL_REQUEST } from '@work/domain/value-objects/built-in-tools';
import { HoldId } from '@work/domain/value-objects/hold-id.vo';
import {
  lineMapOf,
  routesOf,
  stationOf,
} from '@work/domain/value-objects/line-map.fake-spec';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { OwnedPullRequest } from '@work/domain/value-objects/owned-pull-request.vo';
import { PullRequestChecks } from '@work/domain/value-objects/pull-request-checks.vo';
import { ResolvedHandover } from '@work/domain/value-objects/resolved-handover.vo';
import { TaskFailure } from '@work/domain/value-objects/task-failure.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { everybodyActs } from '@work/domain/value-objects/team-actors.fake-spec';
import { TeamMembers } from '@work/domain/value-objects/team-members.vo';
import { TeamStanding } from '@work/domain/value-objects/team-standing.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';

import { noting, saying, seen } from './histories';

const NOW = new Date(Date.UTC(2026, 8, 29, 12));
const OPENED = new Date(Date.UTC(2026, 8, 29, 9));
const SETTLED = new Date(Date.UTC(2026, 8, 29, 10));
const WORKSPACE = WorkspaceId.of('ws_1');
const RUN = RunId.of('run_1');
const HERE = StationId.of('implementation');
const NEXT = StationId.of('code-review');

const lineWhoseStation = (opensPullRequests: boolean) =>
  lineMapOf({
    id: LineId.of('line_1'),
    workspaceId: WORKSPACE,
    teamId: TeamId.of('team_1'),
    key: LineKey.of('delivery'),
    name: LineName.of('Delivery'),
    stations: (
      ['backlog', 'implementation', 'code-review', 'completed'] as const
    ).map((key, position) =>
      stationOf({
        id: StationId.of(key),
        key: StationKey.of(key),
        name: StationName.of(key),
        position,
        kind: key === 'backlog' || key === 'completed' ? key : 'work',
        harness:
          key === 'backlog' || key === 'completed'
            ? undefined
            : HarnessId.of('dev'),
        tools:
          key === 'implementation' && opensPullRequests ? [PULL_REQUEST] : [],
        routes:
          key === 'implementation'
            ? routesOf({ stations: [NEXT], ends: true })
            : undefined,
      }),
    ),
  });

const LINES = {
  opens: lineWhoseStation(true),
  'opens none': lineWhoseStation(false),
};

// How a pull request stands, and what the checks on its head say while it is open.
const OPEN = [
  'passing',
  'pending',
  'cancelled',
  'without checks',
  'failing',
  'failing, unnamed',
  'unread',
] as const;
const STANDS = [...OPEN, 'merged', 'closed'] as const;

type Stands = (typeof STANDS)[number];

const SLOTS = ['api/pull/1', 'docs/pull/2', 'api/pull/3'] as const;

type Slot = (typeof SLOTS)[number];

interface PullRequest {
  readonly slot: Slot;
  readonly stands: Stands;
}

const standing = (
  slot: Slot,
  as: readonly Stands[],
): (readonly PullRequest[])[] => [
  [],
  ...as.map((stands) => [{ slot, stands }]),
];

// The third is opened from the same branch as the first once that one is settled.
const PULL_REQUESTS = standing(SLOTS[0], STANDS).flatMap((first) =>
  standing(SLOTS[1], STANDS).flatMap((second) =>
    (['merged', 'closed'].includes(firstOf(first)?.stands ?? '')
      ? standing(SLOTS[2], STANDS)
      : [[]]
    ).map((third) => [...first, ...second, ...third]),
  ),
);

// What the run wrote as its note, if anything.
const WROTE = ['nothing', 'a note', 'a note Spotlight doubts'] as const;

const GIVEN = ['is done', 'passes on', 'asks', 'failed'] as const;

interface History {
  readonly given: (typeof GIVEN)[number];
  readonly station: keyof typeof LINES;
  readonly driven: boolean;
  readonly wrote: (typeof WROTE)[number];
  // A person stopped the run after it had handed over, or as it failed.
  readonly stopped: boolean;
  readonly pullRequests: readonly PullRequest[];
}

const HISTORIES: readonly History[] = GIVEN.flatMap((given) =>
  (['opens', 'opens none'] as const).flatMap((station) =>
    [false, true].flatMap((driven) =>
      WROTE.flatMap((wrote) =>
        // A stopped run passes nothing on: work-handover-routes.
        (given === 'passes on' ? [false] : [false, true]).flatMap((stopped) =>
          PULL_REQUESTS.map((pullRequests) => ({
            given,
            station,
            driven,
            wrote,
            stopped,
            pullRequests,
          })),
        ),
      ),
    ),
  ),
);

const BODY = TaskNoteBody.of('Look.');
// What a review shows as the run's own report, not as the note.
const ACCOUNT = TaskNoteBody.of('I retried the uploads.');
const UNWRITTEN = TaskNoteBody.of('The work is done.');
const NOTICE = 'Spotlight doubts this.';
const HANDOVERS: Record<History['given'], ResolvedHandover> = {
  'is done': ResolvedHandover.done(BODY, ACCOUNT),
  'passes on': ResolvedHandover.pass(NEXT, BODY),
  asks: ResolvedHandover.asked(BODY, ACCOUNT, [], false),
  failed: ResolvedHandover.failed(BODY, TaskFailure.fromRun('exited')),
};

// Only a run that is done can be kept from it: what else it hands over is one note.
const endedAs = ({ given, wrote }: History): ResolvedHandover =>
  given !== 'is done'
    ? HANDOVERS[given]
    : wrote === 'nothing'
      ? ResolvedHandover.done(UNWRITTEN)
      : ResolvedHandover.withNotice(
          HANDOVERS[given],
          wrote === 'a note Spotlight doubts' ? NOTICE : null,
        );

const handoverOf = (history: History): ResolvedHandover =>
  history.stopped
    ? ResolvedHandover.stoppedByAPerson(endedAs(history))
    : endedAs(history);

// The note of a hand-over that goes where the run said.
const wordsOf = ({ given, wrote }: History): string => {
  if (given !== 'is done' || wrote === 'a note') {
    return BODY.value;
  }

  return wrote === 'nothing' ? UNWRITTEN.value : `${BODY.value}\n\n${NOTICE}`;
};

const urlOf = (slot: Slot): string => `https://github.com/acme/${slot}`;

const owned = ({ slot, stands }: PullRequest): OwnedPullRequest => {
  const settled = stands === 'merged' || stands === 'closed';

  return OwnedPullRequest.of(
    PullRequestUrl.of(urlOf(slot)),
    OPENED,
    settled ? SETTLED : null,
    settled,
    stands === 'merged',
  );
};

const checksOf = ({ slot, stands }: PullRequest): PullRequestChecks[] => {
  const pullRequest = PullRequestUrl.of(urlOf(slot));

  switch (stands) {
    case 'passing':
    case 'pending':
    case 'cancelled':
      return [PullRequestChecks.of({ pullRequest, state: stands })];
    case 'without checks':
      return [PullRequestChecks.of({ pullRequest, state: 'none' })];
    case 'failing':
      return [
        PullRequestChecks.of({
          pullRequest,
          state: 'failing',
          failed: ['unit', 'lint'],
        }),
      ];
    case 'failing, unnamed':
      return [PullRequestChecks.of({ pullRequest, state: 'failing' })];
    case 'unread':
    case 'merged':
    case 'closed':
      return [];
  }
};

const ADA = UserId.of('user_ada');

// A message of a person puts the task on hold, and the next run is their turn.
const heldByAda = (task: Task, line: LineMap): Task =>
  task.heldOnMessage(
    null,
    {
      id: HoldId.of('hold_1'),
      members: TeamMembers.of([ADA]),
      line,
      currentRunStarted: false,
      at: NOW,
    },
    {
      line,
      body: TaskNoteBody.of('Let me look at this.'),
      at: NOW,
      voice: Voice.person(ADA),
    },
    HERE,
    {
      person: ADA,
      team: TeamStanding.of({
        seesTeam: true,
        actsOnTeam: true,
        memberOfTeam: true,
      }),
      actors: everybodyActs,
    },
  );

interface Expected {
  readonly ends: 'finished' | 'passed on' | 'put to a person' | 'failed';
  // Why a person has to look, or that the note has the words of the run.
  readonly because: string;
  readonly by: string | null;
  readonly names: readonly string[];
  readonly canClose: boolean;
  readonly reads: readonly string[];
  // What follows the reason, where a person has to look first.
  readonly follows: string;
  readonly notice: string | null;
  // No agent may answer it.
  readonly onlyForPeople: boolean;
}

const REASONS = {
  'without opening a pull request': 'opened none',
  'closed without merging': 'closed',
  'Checks fail': 'fail',
  'could not read the checks': 'unread',
  'A person stopped the run': 'stopped',
} as const;

const OWN_WORDS = 'the words of the run';

const isOpen = ({ stands }: PullRequest): boolean =>
  stands !== 'merged' && stands !== 'closed';

const repositoryOf = ({ slot }: PullRequest): string => slot.split('/')[0];

oracleProperty({
  id: 'work-handover-ends',
  law: {
    statement:
      'A task whose run hands it over as done finishes, unless a person has to look first. They do when its station opens pull requests and the task has none, except when a person drives the run; when a pull request was closed without merging and none in its repository is open or merged; when checks fail on the head of an open one; when Spotlight could not read these; or, where none of this holds, when a person stopped the run. The note gives the first of these reasons alone, and names each pull request that it is about. The run’s own note follows it, and then what Spotlight could not confirm of that note, which is also kept as its own fact. The person can close the task from the note where nothing may be wrong: with no pull request, with checks that were not read, or after a stop alone. After a stop the question is one for people only, whichever reason the note gives. Checks that run, were cancelled or do not exist hold nothing up. Spotlight reads the checks of the open pull requests, and only for a run that is done. Any other hand-over goes where it goes. While a person holds the task and drives its runs, it stays with them, whatever is handed over.',
    authority:
      "handover-for.spec.ts: 'lets a task finish while its checks pass, run or report nothing', 'names only the pull requests whose checks fail', 'puts to a person a done hand-over whose checks could not be read, with a button to close it', 'ends with what Spotlight could not confirm of the note, whatever keeps the task open, and keeps it as its own fact', 'names failing checks first where others could not be read', 'says first that a pull request was closed without merging', 'puts to a person a done hand-over from a station that opens pull requests, where the task has none' and 'lets a person who drives the run finish the task without one'.",
    limits:
      'Up to two pull requests in one repository and one in another, on a task with no other question or move waiting. The files of the hand-over are not compared, nor what the next run is ordered for.',
  },
  owns: [
    'src/contexts/work/domain/services/handover-for.ts#unopened',
    'src/contexts/work/domain/services/handover-for.ts#finishing',
    'src/contexts/work/domain/services/handover-for.ts#checked',
    'src/contexts/work/application/services/run-routing.service.ts#RunRouting.routed',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.abandonedPullRequests',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.openPullRequests',
  ],
  histories: HISTORIES,
  label: ({ given, station, driven, wrote, stopped, pullRequests }) =>
    [
      `the run ${given} at a station that ${station}`,
      ...(driven ? ['driven by a person'] : []),
      `its note: ${wrote}`,
      ...(stopped ? ['stopped by a person'] : []),
      ...pullRequests.map((each) => `${each.slot} ${each.stands}`),
    ].join('; '),
  model: (history): Expected => {
    const { given, station, driven, wrote, stopped, pullRequests } = history;
    const notice =
      given === 'is done' && wrote === 'a note Spotlight doubts'
        ? NOTICE
        : null;
    const named = (each: readonly PullRequest[]) =>
      each.map(({ slot }) => urlOf(slot));

    if (given !== 'is done') {
      return {
        ends:
          given === 'failed'
            ? 'failed'
            : given === 'passes on' && !driven
              ? 'passed on'
              : 'put to a person',
        because: OWN_WORDS,
        by: RUN.value,
        names: [],
        canClose: false,
        reads: [],
        follows: '',
        notice,
        onlyForPeople: stopped,
      };
    }
    const reads = named(pullRequests.filter(isOpen));
    const calls = (
      because: string,
      about: readonly PullRequest[],
      canClose: boolean,
    ): Expected => ({
      ends: 'put to a person',
      because,
      by: RUN.value,
      names: named(about),
      canClose,
      reads,
      follows:
        wrote === 'nothing'
          ? ''
          : `\n\nThe run's note:\n\n${ACCOUNT.value}${notice === null ? '' : `\n\n${notice}`}`,
      notice,
      onlyForPeople: stopped,
    });
    const abandoned = pullRequests.filter(
      (each) =>
        !pullRequests.some(
          (other) =>
            repositoryOf(other) === repositoryOf(each) &&
            other.stands !== 'closed',
        ),
    );
    const failing = pullRequests.filter(({ stands }) =>
      stands.startsWith('failing'),
    );
    const unread = pullRequests.filter(({ stands }) => stands === 'unread');

    if (pullRequests.length === 0 && station === 'opens' && !driven) {
      return calls('opened none', [], true);
    }
    if (abandoned.length > 0) {
      return calls('closed', abandoned, false);
    }
    if (failing.length > 0) {
      return calls('fail', failing, false);
    }
    if (unread.length > 0) {
      return calls('unread', unread, true);
    }
    if (stopped) {
      return calls('stopped', [], true);
    }

    return {
      ends: driven ? 'put to a person' : 'finished',
      because: OWN_WORDS,
      by: RUN.value,
      names: [],
      canClose: false,
      reads,
      follows: '',
      notice,
      onlyForPeople: false,
    };
  },
  driver: noting(async (history, observe) => {
    const { station, driven, pullRequests } = history;
    const line = LINES[station];
    const reads: string[] = [];
    const routing = new RunRouting(
      partial<TaskPlacementsPort>({
        placementsAt: async (station) => {
          if (!station.equals(NEXT)) {
            throw new Error('the task is placed only where it goes next');
          }

          return [];
        },
      }),
      partial<TaskDispatching>({
        runIdFor: async () => RunId.of('run_2'),
      }),
      { now: () => NOW, sleep: async () => {} },
      {
        onHeads: async (workspace, urls) => {
          if (!workspace.equals(WORKSPACE)) {
            return [];
          }
          reads.push(...urls.map((each) => each.value));

          return pullRequests
            .filter((each) =>
              urls.some((url) => url.value === urlOf(each.slot)),
            )
            .flatMap(checksOf);
        },
      },
    );
    const added = Task.add({
      line,
      at: HERE,
      title: TaskTitle.of('Retry uploads'),
      rank: TaskRank.of('i'),
      now: NOW,
      newId: () => 'task_1',
    });
    const begun = (driven ? heldByAda(added, line) : added).assignRun(
      RUN,
      line,
    );
    const task = await routing.routed(
      handoverOf(history),
      Task.rehydrate({
        ...begun,
        ownedPullRequests: pullRequests.map(owned),
      }),
      line,
      RUN,
    );
    const note = itemAt(task.notes, task.notes.length - 1);
    const body = note?.body.value ?? '';

    const because =
      Object.entries(REASONS).find(([says]) => body.includes(says))?.[1] ??
      (body === wordsOf(history) ? OWN_WORDS : body);
    const noteAt = body.indexOf("\n\nThe run's note:");

    observe('ended', {
      ends: task.finished
        ? 'finished'
        : task.stationId.equals(NEXT)
          ? 'passed on'
          : note?.failure
            ? 'failed'
            : task.awaitingReview
              ? 'put to a person'
              : 'nothing',
      because,
      by: note?.voice.run?.value ?? null,
      names: SLOTS.map(urlOf).filter((each) => body.includes(each)),
      canClose: note?.suggestsClosing ?? false,
      reads,
      follows: noteAt < 0 ? '' : body.slice(noteAt),
      notice: note?.notice ?? null,
      onlyForPeople: Boolean(task.pendingAsk?.stoppedAfter),
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'ended',
      'the task finishes unless a person has to look first',
      seen(observations, 'ended'),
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
      name: 'a task with no pull request finishes',
      law: 'the task finishes unless a person has to look first',
      history: { enumerated: 0 },
      corrupt: saying('ended', {
        ends: 'finished',
        because: OWN_WORDS,
        by: RUN.value,
        names: [],
        canClose: false,
        reads: [],
        follows: '',
        notice: null,
        onlyForPeople: false,
      }),
    },
  ],
});

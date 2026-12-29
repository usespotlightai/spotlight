// Whom a task asks when the person who has it can no longer act on its team, or can again.
//
//   Mo has the task, and works on the team; Pat is on the team     // → it asks Mo, and Pat is told that it is Mo's to answer
//   Mo has the task, and is suspended; Pat is on the team and answers     // → it is Pat's
//   Mo has the task, and is a member again     // → it asks Mo again
//   Pat has the task as an admin off the team, and becomes a member     // → it asks the team, and Pat is not on it
//   Mo holds the task, and is suspended; Pat is on the team and answers     // → it stays Mo's
//   nobody has the task; Pat is on the team and answers     // → it is Pat's
import type { WorkspaceReaderPort } from '@identity/application/ports/workspace-reader.port';
import { WorkspaceAccess } from '@identity/application/services/workspace-access.service';
import { Team } from '@identity/domain/aggregates/team.aggregate';
import { Workspace } from '@identity/domain/aggregates/workspace.aggregate';
import { TeamKey } from '@identity/domain/value-objects/team-key.vo';
import { TeamName } from '@identity/domain/value-objects/team-name.vo';
import { WorkspaceName } from '@identity/domain/value-objects/workspace-name.vo';
import { WorkspaceRole } from '@identity/domain/value-objects/workspace-role.vo';
import { WorkspaceSlug } from '@identity/domain/value-objects/workspace-slug.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PersonPrincipal } from '@shared-kernel/domain/value-objects/principal.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import { WorkAccess } from '@work/application/services/work-access.service';
import {
  actingAs,
  LINE,
  openFrom,
  RANK,
  stationAt,
  TEAM_ID,
} from '@work/domain/aggregates/delivery-tasks.fake-spec';
import { InboxRequest } from '@work/domain/aggregates/inbox-request.aggregate';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { AssignedToAnotherPersonError } from '@work/domain/exceptions/assigned-to-another-person.error';
import { NotOnTheTeamAskedError } from '@work/domain/exceptions/not-on-the-team-asked.error';
import { TeamMembershipRequiredError } from '@work/domain/exceptions/team-membership-required.error';
import { UnknownTaskError } from '@work/domain/exceptions/unknown-task.error';
import type { ConversationViewer } from '@work/domain/services/conversation-audience';
import { TaskWaits } from '@work/domain/services/task-waits';
import { HoldId } from '@work/domain/value-objects/hold-id.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { TeamMembers } from '@work/domain/value-objects/team-members.vo';
import { TeamStanding } from '@work/domain/value-objects/team-standing.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';

import { noting, saying, seen } from './histories';
import { type Place, PLACES, placeText } from './team-money-ways-in';
import { WorkspaceInMemory } from './workspace-in-memory';

const ASKED_AT = new Date(Date.UTC(2026, 11, 28, 10));
const ANSWERED_AT = new Date(Date.UTC(2026, 11, 28, 11));

const ANN = UserId.of('user_ann');
const MO = UserId.of('user_mo');
const PAT = UserId.of('user_pat');

const HAVE_IT = ['nobody', 'Mo', 'Pat'] as const;

type Has = (typeof HAVE_IT)[number];

interface Moment {
  readonly mo: Place;
  readonly pat: Place;
}

interface History {
  readonly has: Has;
  readonly patWrote: boolean;
  // Whoever has it took it over from the line with a message.
  readonly onHold: boolean;
  readonly first: Moment;
  readonly later: Moment;
}

const ON_THE_TEAM: Place = { role: 'member', onTeam: true, suspended: false };

const bool = [false, true] as const;

const HISTORIES: readonly History[] = bool.flatMap((patWrote) =>
  PLACES.flatMap((pat) =>
    PLACES.flatMap((one): History[] => [
      // Mo comes and goes, and whoever asks stays where they are.
      ...PLACES.map((other): History => ({
        has: 'Mo',
        patWrote,
        onHold: false,
        first: { mo: one, pat },
        later: { mo: other, pat },
      })),
      // On hold, the person who has it is one who worked on the team when they took it.
      ...(['Mo', 'Pat'] as const).map((has): History => ({
        has,
        patWrote,
        onHold: true,
        first:
          has === 'Mo'
            ? { mo: ON_THE_TEAM, pat }
            : { mo: pat, pat: ON_THE_TEAM },
        later: { mo: one, pat },
      })),
      // Whoever asks comes and goes.
      ...(['nobody', 'Pat'] as const).map((has): History => ({
        has,
        patWrote,
        onHold: false,
        first: { mo: ON_THE_TEAM, pat },
        later: { mo: ON_THE_TEAM, pat: one },
      })),
    ]),
  ),
);

// ---- The rule ----

const reads = (place: Place): boolean => place !== null && !place.suspended;

const acts = (place: Place): boolean =>
  reads(place) && (place?.onTeam === true || place?.role !== 'member');

const isOnTeam = (place: Place): boolean =>
  reads(place) && place?.onTeam === true;

interface Shown {
  // What Pat is to the question.
  readonly standing: string | null;
  readonly waitsForPat: boolean;
  readonly answering: string;
  // Who has the task once Pat has tried to answer.
  readonly hasItThen: Has;
  // Who has it once Pat, who can act on the team, answered in a chat instead, by its own words or by news of them.
  readonly hasItAfterWords: readonly Has[];
  // Whether Pat finds a request to look at new memories, and an alert, and what they are to each.
  readonly memories: string;
  readonly alert: string;
}

const expectedAt = (
  { has, patWrote, onHold }: History,
  { mo, pat }: Moment,
): Shown => {
  const counts =
    (has === 'Mo' && acts(mo)) || (has === 'Pat' && acts(pat)) ? has : 'nobody';
  const isAsked = counts === 'Pat' || (counts === 'nobody' && isOnTeam(pat));
  const refusal =
    counts === 'nobody' ? 'for the team to answer' : 'for its assignee';
  const reachedBy = (isTheirs: boolean): string =>
    counts === 'Pat'
      ? 'as the assignee'
      : counts === 'nobody' && isTheirs
        ? 'as one of those it asks'
        : 'only to look at';

  return {
    standing:
      counts === 'Pat'
        ? 'assignee'
        : isAsked
          ? 'team'
          : counts === 'Mo' && patWrote
            ? 'following'
            : null,
    waitsForPat: isAsked,
    answering: !reads(pat)
      ? 'no such task'
      : !acts(pat)
        ? 'only for the team'
        : isAsked || onHold
          ? 'answered'
          : refusal,
    hasItThen: isAsked && !onHold ? 'Pat' : has,
    // Somebody who is suspended or off the team is not tried here.
    hasItAfterWords: ['person', 'world'].map(() =>
      isAsked && isOnTeam(pat) && !onHold ? 'Pat' : has,
    ),
    memories:
      counts === 'Pat' || (counts === 'nobody' && reads(pat))
        ? reachedBy(isOnTeam(pat))
        : 'not shown',
    alert: acts(pat) ? reachedBy(true) : 'not shown',
  };
};

// ---- The code ----

const WORKSPACE = LINE.workspaceId;

const accessIn = ({ mo, pat }: Moment): WorkAccess => {
  const placed = [
    { person: MO, place: mo },
    { person: PAT, place: pat },
  ].flatMap(({ person, place }) => (place ? [{ person, place }] : []));
  const memory = new WorkspaceInMemory(
    Workspace.rehydrate({
      id: WORKSPACE,
      name: WorkspaceName.of('Acme'),
      slug: WorkspaceSlug.of('acme'),
      members: [
        { userId: ANN, role: WorkspaceRole.owner, suspendedAt: null },
        ...placed.map(({ person, place }) => ({
          userId: person,
          role: WorkspaceRole.of(place.role),
          suspendedAt: place.suspended ? ASKED_AT : null,
        })),
      ],
      version: 1,
    }),
    Team.rehydrate({
      id: TEAM_ID,
      workspaceId: WORKSPACE,
      key: TeamKey.of('platform'),
      name: TeamName.of('Platform'),
      origin: 'configuration',
      members: [
        ANN,
        ...placed
          .filter(({ place }) => place.onTeam)
          .map(({ person }) => person),
      ],
      version: 1,
    }),
  );
  const access = new WorkspaceAccess(
    partial({}),
    memory.workspaces,
    memory.teams,
  );

  return new WorkAccess(
    access,
    partial<WorkspaceReaderPort>({
      findTeamForViewer: async (teamId, viewer) =>
        (await access.permissionsInWorkspaceOfTeam(
          teamId,
          PersonPrincipal.of(viewer),
        ))
          ? {
              workspaceId: WORKSPACE,
              teamId,
              teamKey: 'platform',
              slug: 'acme',
              origin: 'configuration',
            }
          : null,
    }),
    partial({}),
    partial({}),
  );
};

const TURN = RunId.of('run_turn');

const PERSON_OF = { nobody: null, Mo: MO, Pat: PAT } as const;

const taskOf = ({ has, patWrote, onHold }: History): Task => {
  const added = Task.add({
    line: LINE,
    at: stationAt('spec').id,
    title: TaskTitle.of('Retry uploads'),
    rank: RANK,
    createdBy: PERSON_OF[has] ?? ANN,
    now: ASKED_AT,
    newId: () => 'task_1',
  });
  const written = patWrote
    ? added.receiveMessage(
        null,
        {
          line: LINE,
          body: TaskNoteBody.of('It fails for large files.'),
          at: ASKED_AT,
          voice: Voice.person(PAT),
        },
        null,
        actingAs(PAT),
      )
    : added;
  const question = {
    line: LINE,
    body: TaskNoteBody.of('Which queue should I drain?'),
    at: ASKED_AT,
    voice: Voice.station(),
  };
  const holder = onHold ? PERSON_OF[has] : null;

  if (holder) {
    return written
      .assignRun(RunId.of('run_line'), LINE)
      .heldOnMessage(
        null,
        {
          id: HoldId.of('hold_1'),
          members: TeamMembers.of([ANN, MO, PAT]),
          line: LINE,
          currentRunStarted: true,
          at: ASKED_AT,
        },
        {
          line: LINE,
          body: TaskNoteBody.of('Use a bounded queue.'),
          at: ASKED_AT,
          voice: Voice.person(holder),
        },
        stationAt('spec').id,
        {
          ...actingAs(holder),
          team: TeamStanding.of({
            seesTeam: true,
            actsOnTeam: true,
            memberOfTeam: true,
          }),
        },
      )
      .assignRun(TURN, LINE)
      .putToAPerson(TURN, { ...question, voice: Voice.station(TURN) });
  }

  const asked = written.askedAbout(question, null);

  return has === 'nobody' ? asked.unassign() : asked;
};

const holderOf = (task: Task): Has | 'somebody else' =>
  HAVE_IT.find((each) =>
    task.assignee === null
      ? each === 'nobody'
      : PERSON_OF[each]?.equals(task.assignee) === true,
  ) ?? 'somebody else';

const answeredBy = (
  task: Task,
  viewer: ConversationViewer,
): { readonly answering: string; readonly task: Task } => {
  try {
    const answered = task.answerAs(viewer, openFrom(task), {
      line: LINE,
      body: TaskNoteBody.of('The upload queue.'),
      at: ANSWERED_AT,
      voice: Voice.person(viewer.person),
    });

    return { answering: 'answered', task: answered };
  } catch (error) {
    if (error instanceof UnknownTaskError) {
      return { answering: 'no such task', task };
    }
    if (error instanceof TeamMembershipRequiredError) {
      return { answering: 'only for the team', task };
    }
    if (error instanceof AssignedToAnotherPersonError) {
      return { answering: 'for its assignee', task };
    }
    if (error instanceof NotOnTheTeamAskedError) {
      return { answering: 'for the team to answer', task };
    }
    throw error;
  }
};

const afterWordsOf = (
  task: Task,
  voice: Voice,
  viewer: ConversationViewer,
): Has | 'somebody else' =>
  holderOf(
    (viewer.team.takesTasks &&
      task.reactTo(
        {
          kind: 'answers',
          to: openFrom(task),
          aside: null,
          line: LINE,
          body: TaskNoteBody.of('The upload queue.'),
          anchor: null,
        },
        {
          at: ANSWERED_AT,
          voice,
          fromOutside: false,
          members: TeamMembers.of([PAT]),
          actors: viewer.actors,
          attachments: [],
          ranksAtDestination: [],
        },
      )) ||
      task,
  );

const requestFor = (
  form: 'memories' | 'alert',
  task: Task,
  viewer: ConversationViewer,
): string => {
  const visibility = {
    form,
    viewer: viewer.person,
    assignee: task.assignee,
    team: viewer.team,
    actors: viewer.actors,
  };

  if (!InboxRequest.visibleTo(visibility)) {
    return 'not shown';
  }

  const standing = InboxRequest.standingOf(visibility);

  if (standing === 'assignee') {
    return 'as the assignee';
  }

  return standing === null ? 'only to look at' : 'as one of those it asks';
};

const shownAt = async (task: Task, moment: Moment): Promise<unknown> => {
  const viewer = await accessIn(moment).viewerOn(TEAM_ID, PAT);
  const { answering, task: answered } = answeredBy(task, viewer);

  return {
    standing: task.conversationStandingOf(viewer),
    waitsForPat: TaskWaits.forViewer(
      {
        running: task.running,
        finished: task.finished,
        atCompleted: false,
        harnessed: true,
        hold: null,
        pending: { assignee: task.assignee, ask: task.openAsk },
      },
      viewer,
    ).waitingForYou,
    answering,
    hasItThen: holderOf(answered),
    hasItAfterWords: [Voice.person(PAT), Voice.world(PAT)].map((voice) =>
      afterWordsOf(task, voice, viewer),
    ),
    memories: requestFor('memories', task, viewer),
    alert: requestFor('alert', task, viewer),
  };
};

const EXAMPLE = HISTORIES.findIndex(
  ({ has, onHold, first }) =>
    has === 'Mo' &&
    !onHold &&
    first.mo?.suspended === true &&
    first.pat?.role === 'member' &&
    isOnTeam(first.pat),
);

oracleProperty({
  id: 'work-assignee-who-counts',
  law: {
    statement:
      'The person who has a task decides whom it asks only while they can act on its team: as an active member of it, or as an active owner or admin of its workspace. While they cannot, the task asks as if nobody had it: its question waits for the active members of the team, each of them may answer it, and a request on it is shown to everybody who reads the workspace. The task stays theirs until somebody else answers, and asks them again as soon as they can act again. As with a task that nobody has, the member who answers first gets it. A task on hold stays with the person who holds it: everybody who can act on the team may answer it, and it is still theirs. Whoever may not answer is told whether it is for the assignee or for the team.',
    authority:
      "The product decision of 28 December 2026. conversation-audience.spec.ts: 'stands a member of the team as the team while the assignee cannot act on it'. inbox-request.aggregate.spec.ts: 'is anyone who sees the task’s team while its assignee cannot act on the team'. task.asks.spec.ts: 'gives the task to the colleague who answers for somebody who cannot act on the team'.",
    limits:
      'One question of a station, one team, two people and two moments. A question that names somebody, as an approval can, is not here, nor is a task that a chat holds, nor a message from outside by somebody who is not on the team or is suspended. The places are set in the stored workspace, not through the requests that change them. What the inbox lists is held by inbox-readings.e2e-spec.mts, and who is told of it by notifications-arrivals.oracle.test.mts.',
  },
  owns: [
    'src/contexts/work/domain/value-objects/team-actors.vo.ts#TeamActors.assigneeWhoCounts',
    'src/contexts/work/domain/services/conversation-audience.ts#ConversationAudience.standingOf',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.conversationStandingOf',
    'src/contexts/work/application/services/work-access.service.ts#WorkAccess.viewerOn',
    'src/contexts/identity/domain/services/team-access.ts#TeamAccess.actorsOnEach',
  ],
  histories: HISTORIES,
  label: ({ has, patWrote, onHold, first, later }) =>
    `${has} ${onHold ? 'holds' : 'has'} the task${patWrote ? ', in which Pat wrote' : ''}; ${[
      first,
      later,
    ]
      .map(({ mo, pat }) => `Mo is a ${placeText(mo)}, Pat a ${placeText(pat)}`)
      .join('; then ')}`,
  model: (history) => ({
    first: expectedAt(history, history.first),
    later: expectedAt(history, history.later),
  }),
  driver: noting(async (history, observe) => {
    const task = taskOf(history);

    observe('first', await shownAt(task, history.first));
    observe('later', await shownAt(task, history.later));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'first',
      'whom it asks',
      seen(observations, 'first'),
      expected.first,
    ) ??
    differs(
      'later',
      'whom it asks later',
      seen(observations, 'later'),
      expected.later,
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
      name: 'the question of a suspended person waits for nobody',
      law: 'whom it asks',
      history: { enumerated: EXAMPLE },
      corrupt: saying('first', {
        standing: null,
        waitsForPat: false,
        answering: 'for its assignee',
        hasItThen: 'Mo',
        hasItAfterWords: ['Mo', 'Mo'],
        memories: 'not shown',
        alert: 'only to look at',
      }),
    },
    {
      name: 'a colleague who answers does not get the task of a suspended person',
      law: 'whom it asks later',
      history: { enumerated: EXAMPLE },
      corrupt: saying('later', {
        standing: 'team',
        waitsForPat: true,
        answering: 'answered',
        hasItThen: 'Mo',
        hasItAfterWords: ['Mo', 'Mo'],
        memories: 'as one of those it asks',
        alert: 'as one of those it asks',
      }),
    },
  ],
});

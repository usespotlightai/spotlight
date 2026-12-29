// A task on the delivery line, walked through any steps of runs, people, pull requests and happenings, as plain facts.
import type { RunFactsPort } from '@runs/application/ports/run-facts.port';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { itemAt } from '@shared-kernel/domain/item-at';
import { Happening } from '@shared-kernel/domain/value-objects/happening.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { pullRequestChecks } from '@work/application/ports/pull-request-checks.fake-spec';
import type { TaskPlacementsPort } from '@work/application/ports/task-placements.port';
import type { TaskDispatching } from '@work/application/services/dispatch-task.service';
import { handedToRun } from '@work/application/services/handed-to-run';
import { LineResuming } from '@work/application/services/line-resuming.service';
import { RunRouting } from '@work/application/services/run-routing.service';
import {
  START,
  TEAM_ID,
  PEOPLE,
  STATION_KEYS,
  TEAM,
  actingAs,
  LINEAR,
  LINE,
  type StationName,
  stationAt,
  RANK,
  askingApproval,
  connectionOf,
  openFrom,
  opened,
  loadable,
} from '@work/domain/aggregates/delivery-tasks.fake-spec';
import { Task } from '@work/domain/aggregates/task.aggregate';
import type { TaskNote } from '@work/domain/entities/task-note.entity';
import { TaskDeleted } from '@work/domain/events/task-deleted.event';
import { TaskReopened } from '@work/domain/events/task-reopened.event';
import { TaskRunAssigned } from '@work/domain/events/task-run-assigned.event';
import { TaskRunDetached } from '@work/domain/events/task-run-detached.event';
import { TaskRunEnded } from '@work/domain/events/task-run-ended.event';
import { AssignedToAnotherPersonError } from '@work/domain/exceptions/assigned-to-another-person.error';
import { InvalidApprovalAnswerError } from '@work/domain/exceptions/invalid-approval-answer.error';
import { InvalidTaskTransitionError } from '@work/domain/exceptions/invalid-task-transition.error';
import { MoveDeniedError } from '@work/domain/exceptions/move-denied.error';
import { NotOnTheTeamAskedError } from '@work/domain/exceptions/not-on-the-team-asked.error';
import { StaleTaskRevisionError } from '@work/domain/exceptions/stale-task-revision.error';
import { TaskOnHoldError } from '@work/domain/exceptions/task-on-hold.error';
import { ConversationAudience } from '@work/domain/services/conversation-audience';
import { Placement } from '@work/domain/services/placement';
import { ReactionFor } from '@work/domain/services/reaction-for';
import { Anchor } from '@work/domain/value-objects/anchor.vo';
import { AwaitedTurn } from '@work/domain/value-objects/awaited-turn.vo';
import type { HappeningPayload } from '@work/domain/value-objects/happening-payload';
import { HarnessSession } from '@work/domain/value-objects/harness-session.vo';
import type { HoldEnd } from '@work/domain/value-objects/hold-end';
import { HoldId } from '@work/domain/value-objects/hold-id.vo';
import { ResolvedHandover } from '@work/domain/value-objects/resolved-handover.vo';
import { TaskFailure } from '@work/domain/value-objects/task-failure.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskRevision } from '@work/domain/value-objects/task-revision.vo';
import { everybodyActs } from '@work/domain/value-objects/team-actors.fake-spec';
import { TeamStanding } from '@work/domain/value-objects/team-standing.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';

const senderOf = (
  note: Parameters<Task['receiveMessage']>[1],
  team: TeamStanding,
): Parameters<Task['receiveMessage']>[3] => ({
  person: note.voice.author ?? UserId.of('user_nobody'),
  team,
  actors: everybodyActs,
});

const PULL_REQUESTS = {
  api: PullRequestUrl.of('https://github.com/acme/api/pull/7'),
  docs: PullRequestUrl.of('https://github.com/acme/docs/pull/3'),
} as const;
const HAPPENINGS = {
  'changes-requested': 'github.pull_request.changes-requested',
  commented: 'github.pull_request.commented',
  merged: 'github.pull_request.merged',
  'checks-failed': 'github.checks.failed',
} as const;
const EVERYONE = ['leon', 'maya', 'ola'] as const;
const REPOS = ['api', 'docs'] as const;
const ANSWERING: readonly Which[] = ['changes-requested', 'commented'];

export type Person = keyof typeof PEOPLE;
export type Repo = keyof typeof PULL_REQUESTS;
export type Which = keyof typeof HAPPENINGS;
export type Actor = Person | 'holder';
export type Ending = 'done' | 'review' | 'failed' | 'pass';

export type Step =
  | { readonly kind: 'dispatch' }
  | { readonly kind: 'stray-assign' }
  | { readonly kind: 'assign'; readonly to: Person | null }
  | {
      readonly kind: 'run-ends';
      readonly stale: boolean;
      readonly ending: Ending;
      readonly pick: number;
    }
  | { readonly kind: 'turn-kept'; readonly stale: boolean }
  | { readonly kind: 'ask-approval'; readonly of: Person | null }
  | { readonly kind: 'ask-connection'; readonly of: Person }
  | { readonly kind: 'connected'; readonly by: Person }
  | { readonly kind: 'answer'; readonly by: Person; readonly approve: boolean }
  | { readonly kind: 'resolve'; readonly by: Person }
  | { readonly kind: 'message'; readonly by: Person }
  | {
      readonly kind: 'resume';
      readonly by: Actor;
      readonly next: HoldEnd;
      readonly pick: number;
    }
  | {
      readonly kind: 'move';
      readonly by: Actor;
      readonly to: StationName;
      readonly stale: boolean;
    }
  | {
      readonly kind: 'happening';
      readonly which: Which;
      readonly anchored: boolean;
      readonly closes: Repo | null;
    }
  | { readonly kind: 'pr-opened'; readonly repo: Repo }
  | {
      readonly kind: 'pr-closed';
      readonly repo: Repo;
      readonly merged: boolean;
      // On GitHub it closed in the same second as the step before.
      readonly sameSecond?: true;
    }
  | { readonly kind: 'pr-reopened'; readonly repo: Repo }
  | { readonly kind: 'hook-failed' }
  | { readonly kind: 'run-dropped' }
  | { readonly kind: 'delete' };

const REFUSALS = [
  InvalidTaskTransitionError,
  StaleTaskRevisionError,
  MoveDeniedError,
  TaskOnHoldError,
  AssignedToAnotherPersonError,
  NotOnTheTeamAskedError,
  InvalidApprovalAnswerError,
];

const refused = (error: unknown): boolean =>
  REFUSALS.some((type) => error instanceof type);

interface World {
  task: Task;
  now: Date;
  runs: number;
  holds: number;
  readonly revisionOf: Map<string, number>;
  readonly stationOf: Map<string, StationId>;
  readonly attempts: Map<string, number>;
  lastRun: RunId | null;
}

const placements: TaskPlacementsPort = {
  placementsAt: async () => [],
};
const facts: RunFactsPort = { of: async () => [] };

const servicesOf = (world: World) => {
  const clock: ClockPort = { now: () => world.now, sleep: async () => {} };
  const dispatch: TaskDispatching = {
    runIdFor: async () => RunId.of(`run_${++world.runs}`),
  };

  return {
    dispatch,
    routing: new RunRouting(placements, dispatch, clock, pullRequestChecks()),
    resuming: new LineResuming(placements, facts, dispatch, clock),
  };
};

type Services = ReturnType<typeof servicesOf>;

const said = (world: World, body: string, voice: Voice) => ({
  line: LINE,
  body: TaskNoteBody.of(body),
  at: world.now,
  voice,
});

const staleRun = RunId.of('run_stale');

const runOf = (world: World, stale: boolean): RunId | null =>
  stale ? staleRun : world.task.currentRunId;

const handoverOf = (task: Task, ending: Ending, choice: number) => {
  const here = LINE.stationAt(task.stationId);
  const routes = here?.passesTo ?? [];
  const body = TaskNoteBody.of('Uploads retry now.');

  switch (ending) {
    case 'done':
      return here?.ends
        ? ResolvedHandover.done(body)
        : ResolvedHandover.review(body);
    case 'review':
      return ResolvedHandover.review(body);
    case 'failed':
      return ResolvedHandover.failed(body, TaskFailure.fromRun('runner-lost'));
    case 'pass': {
      const to = itemAt(routes, choice % Math.max(routes.length, 1));

      return to
        ? ResolvedHandover.pass(to, body)
        : ResolvedHandover.review(body);
    }
  }
};

const payloadOf = (which: Which, closes: Repo | null): HappeningPayload => ({
  happening: Happening.of(HAPPENINGS[which]),
  summary: `The pull request was ${which}.`,
  answers: ANSWERING.includes(which),
  state: 'raised',
  closedPullRequest:
    which === 'merged' && closes ? PULL_REQUESTS[closes] : null,
});

const actorOf = (task: Task, by: Actor): UserId =>
  by === 'holder' ? (task.openHold?.by ?? PEOPLE.leon) : PEOPLE[by];

const runEnded = async (
  world: World,
  services: Services,
  each: Extract<Step, { kind: 'run-ends' }>,
): Promise<Task> => {
  const run = runOf(world, each.stale);

  if (!run) {
    throw new InvalidTaskTransitionError('No run works on the task.');
  }

  return services.routing.routed(
    handoverOf(world.task, each.ending, each.pick),
    world.task,
    LINE,
    run,
  );
};

const turnKept = (world: World, stale: boolean): Task => {
  const run = runOf(world, stale);

  if (!run) {
    throw new InvalidTaskTransitionError('No run works on the task.');
  }

  const attempt = (world.attempts.get(run.value) ?? 0) + 1;
  world.attempts.set(run.value, attempt);

  return world.task.awaitTurn({
    turn: AwaitedTurn.of(run, attempt),
    note: said(world, 'Which queue should I drain?', Voice.station(run)),
    session: HarnessSession.of(`session_${run.value}`),
    runner: RunnerId.of('runner_1'),
    runAsked: true,
  });
};

const answered = async (
  world: World,
  services: Services,
  each: Extract<Step, { kind: 'answer' }>,
): Promise<Task> => {
  const task = world.task;
  const from = openFrom(task);
  const decision = task.openAsk?.approval?.open
    ? each.approve
      ? 'approved'
      : 'dismissed'
    : null;

  return handedToRun(
    services.dispatch,
    task.answerAs(
      actingAs(PEOPLE[each.by]),
      from,
      said(world, 'Drain the upload queue.', Voice.person(PEOPLE[each.by])),
      decision,
    ),
    LINE,
  );
};

const messaged = async (
  world: World,
  services: Services,
  by: Person,
): Promise<Task> => {
  const task = world.task;
  const run = task.currentRunId ?? world.lastRun;

  if (!run) {
    throw new InvalidTaskTransitionError('No run of the task to message.');
  }

  const at = world.stationOf.get(run.value) ?? null;
  const note = said(world, 'Use a bounded queue.', Voice.person(PEOPLE[by]));
  const received = task.holdsOnMessage(run, note.voice, at, LINE)
    ? task.heldOnMessage(
        run,
        {
          id: HoldId.of(`hold_${++world.holds}`),
          members: TEAM,
          line: LINE,
          currentRunStarted: true,
          at: world.now,
        },
        note,
        at,
        actingAs(PEOPLE[by]),
      )
    : task.receiveMessage(
        run,
        note,
        at,
        senderOf(note, actingAs(PEOPLE[by]).team),
      );

  return handedToRun(services.dispatch, received, LINE);
};

const resumed = (
  world: World,
  services: Services,
  each: Extract<Step, { kind: 'resume' }>,
): Promise<Task> => {
  const here = LINE.stationAt(world.task.stationId);
  const routes = here?.passesTo ?? [];

  return services.resuming.resumed(world.task, LINE, {
    by: actorOf(world.task, each.by),
    next: each.next,
    to:
      each.next === 'move-on'
        ? (routes[each.pick % Math.max(routes.length, 1)] ?? null)
        : null,
    verdict: null,
    summary: 'Kept the queue bounded.',
    endingTurn: null,
  });
};

const moved = async (
  world: World,
  services: Services,
  each: Extract<Step, { kind: 'move' }>,
): Promise<Task> => {
  const current = world.task.revision.value;
  const seen = each.stale && current > 0 ? current - 1 : current;
  const task = world.task.assertRevision(TaskRevision.of(seen));
  const to = stationAt(each.to);
  const placed = task.placeAt(
    LINE,
    to.id,
    RANK,
    {
      line: LINE,
      body: TaskNoteBody.movedTo(to.name),
      at: world.now,
      voice: Voice.station(),
    },
    { mover: actorOf(world.task, each.by) },
  );

  return placed.moved
    ? handedToRun(services.dispatch, placed.task, LINE)
    : placed.task;
};

const reacted = async (
  world: World,
  services: Services,
  each: Extract<Step, { kind: 'happening' }>,
): Promise<Task> => {
  const task = world.task;
  const payload = payloadOf(each.which, each.closes);
  const outcome = ReactionFor.happened({
    task,
    line: LINE,
    payload,
    anchor: each.anchored ? Anchor.of({ body: 'Rename it.' }) : null,
  });
  const updated = task.reactTo(outcome, {
    at: world.now,
    voice: Voice.fromHappening(payload.happening),
    fromOutside: false,
    members: TEAM,
    attachments: [],
    ranksAtDestination: [],
  });

  return updated ? handedToRun(services.dispatch, updated, LINE) : task;
};

const STEP_MS = 60_000;

const closedAt = (
  { sameSecond }: Extract<Step, { kind: 'pr-closed' }>,
  now: Date,
): Date => (sameSecond ? new Date(now.getTime() - STEP_MS) : now);

const prClosed = async (
  world: World,
  services: Services,
  each: Extract<Step, { kind: 'pr-closed' }>,
): Promise<Task> => {
  const task = world.task;
  const closed = task.pullRequestClosed(
    PULL_REQUESTS[each.repo],
    closedAt(each, world.now),
    { line: LINE, ranksAtHeldMove: [] },
    each.merged,
  );

  return task.moveHeldTo && !closed.stationId.equals(task.stationId)
    ? handedToRun(services.dispatch, closed, LINE)
    : closed;
};

const hookFailed = async (world: World, services: Services): Promise<Task> => {
  const task = world.task;

  if (task.supersedesHookFailureAt(task.stationId)) {
    return task;
  }

  return handedToRun(
    services.dispatch,
    task.failed(
      TaskFailure.fromHook('core/notify', 'rejected'),
      said(world, 'The hook rejected the run.', Voice.station()),
      null,
      LINE,
      task.deferredMoveTo ? Placement.entering('deferred', []) : null,
    ),
    LINE,
  );
};

const applied = async (world: World, each: Step): Promise<Task> => {
  const services = servicesOf(world);
  const task = world.task;

  switch (each.kind) {
    case 'dispatch':
      return handedToRun(services.dispatch, task, LINE);
    case 'stray-assign':
      return task.assignRun(RunId.of(`run_${++world.runs}`), LINE);
    case 'assign':
      return each.to ? task.assign(PEOPLE[each.to], TEAM) : task.unassign();
    case 'run-ends':
      return runEnded(world, services, each);
    case 'turn-kept':
      return turnKept(world, each.stale);
    case 'ask-approval': {
      const run = task.currentRunId;

      return run
        ? askingApproval(task, run, each.of ? PEOPLE[each.of] : null, world.now)
        : task;
    }
    case 'ask-connection': {
      const run = task.currentRunId;

      return run
        ? task.askToConnect(
            run,
            said(world, 'Connect Linear.', Voice.station(run)),
            connectionOf(PEOPLE[each.of]),
          ).task
        : task;
    }
    case 'connected':
      return (
        task.connectionMade(TEAM_ID, LINEAR, PEOPLE[each.by], {
          line: LINE,
          at: world.now,
        }) ?? task
      );
    case 'answer':
      return answered(world, services, each);
    case 'resolve':
      return task.resolveAs(
        actingAs(PEOPLE[each.by]),
        openFrom(task),
        said(world, 'Resolved.', Voice.person(PEOPLE[each.by])),
      );
    case 'message':
      return messaged(world, services, each.by);
    case 'resume':
      return resumed(world, services, each);
    case 'move':
      return moved(world, services, each);
    case 'happening':
      return reacted(world, services, each);
    case 'pr-opened': {
      const run = task.currentRunId;

      return run
        ? task.recordPullRequest(run, PULL_REQUESTS[each.repo], world.now, LINE)
        : task;
    }
    case 'pr-closed':
      return prClosed(world, services, each);
    case 'pr-reopened':
      return task.pullRequestReopened(PULL_REQUESTS[each.repo], null);
    case 'hook-failed':
      return hookFailed(world, services);
    case 'run-dropped': {
      const run = task.currentRunId;

      return run ? task.dropUnstartedRun(run) : task;
    }
    case 'delete':
      return task.deleted(LINE, world.now);
  }
};

const DELETE: Step = { kind: 'delete' };

export interface Walk {
  readonly start: StationName;
  readonly steps: readonly Step[];
  readonly deleted: boolean;
}

export const stepsOf = ({ steps, deleted }: Walk): readonly Step[] =>
  deleted ? [...steps, DELETE] : steps;

const keyOf = (id: StationId | null): StationName | null =>
  id === null
    ? null
    : (STATION_KEYS.find((key) => stationAt(key).id.equals(id)) ?? null);

const nameOf = (id: UserId): Person | null =>
  EVERYONE.find((name) => PEOPLE[name].equals(id)) ?? null;

const lastAsked = (task: Task): TaskNote | null =>
  [...task.notes].reverse().find((note) => note.kind === 'asked') ?? null;

const askOf = (task: Task): Standing['asks'] => {
  const asked = task.awaitingReview ? lastAsked(task) : null;

  if (asked === null) {
    return null;
  }

  return asked.approval
    ? 'approval'
    : asked.connectionAsk
      ? 'connection'
      : 'question';
};

// What the task shows after a step.
interface Standing {
  readonly station: StationName | null;
  readonly revision: number;
  readonly finished: boolean;
  readonly run: string | null;
  readonly assignee: Person | null;
  // A conversation with a person is open.
  readonly open: boolean;
  readonly waits: boolean;
  readonly asks: 'question' | 'approval' | 'connection' | null;
  readonly hold: {
    readonly by: Person | null;
    readonly moveTo: StationName | null;
  } | null;
  readonly deferredTo: StationName | null;
  readonly heldTo: StationName | null;
  readonly pullRequests: readonly {
    readonly repo: Repo | null;
    readonly settled: boolean;
    readonly closeRouted: boolean;
  }[];
  readonly notes: number;
}

const standingOf = (task: Task): Standing => {
  const hold = task.openHold;

  return {
    station: keyOf(task.stationId),
    revision: task.revision.value,
    finished: task.finished,
    run: task.currentRunId?.value ?? null,
    assignee: task.assignee && nameOf(task.assignee),
    open: task.openConversation !== null,
    waits: task.awaitingReview,
    asks: askOf(task),
    hold: hold && {
      by: nameOf(hold.by),
      moveTo: keyOf(hold.heldMove?.to ?? null),
    },
    deferredTo: keyOf(task.deferredMoveTo),
    heldTo: keyOf(task.moveHeldTo),
    pullRequests: task.ownedPullRequests.map((each) => ({
      repo: REPOS.find((repo) => PULL_REQUESTS[repo].equals(each.url)) ?? null,
      settled: each.settled,
      closeRouted: each.closeRouted,
    })),
    notes: task.notes.length,
  };
};

// Whether the inbox of a person offers the answer or the resolving that the step makes.
const offeredTo = (task: Task, each: Step): boolean | null => {
  if (each.kind !== 'answer' && each.kind !== 'resolve') {
    return null;
  }

  const acting = TeamStanding.of({
    seesTeam: true,
    actsOnTeam: true,
    memberOfTeam: true,
  });
  const conversant = task.conversantOf(actingAs(PEOPLE[each.by]));

  return (
    task.openConversation !== null &&
    (each.kind === 'resolve'
      ? ConversationAudience.mayResolve(acting, conversant)
      : ConversationAudience.mayAnswer(acting, conversant))
  );
};

const LATER = new Date('2100-01-01T00:00:00.000Z');

const accepts = (give: () => Task | null): boolean => {
  try {
    return give() !== null;
  } catch (error) {
    if (refused(error)) {
      return false;
    }
    throw error;
  }
};

// Whether someone can give the approval or make the connection that the task waits for.
const givable = (task: Task): boolean | null => {
  const ask = task.awaitingReview ? lastAsked(task) : null;
  const connection = ask?.connectionAsk;

  if (ask?.approval?.open) {
    return EVERYONE.some((name) =>
      accepts(() =>
        task.answerAs(
          actingAs(PEOPLE[name]),
          openFrom(task),
          {
            line: LINE,
            body: TaskNoteBody.of('Go ahead.'),
            at: LATER,
            voice: Voice.person(PEOPLE[name]),
          },
          'approved',
        ),
      ),
    );
  }

  return connection && !connection.met
    ? accepts(() =>
        task.connectionMade(
          connection.teamId,
          connection.integration,
          connection.personId,
          { line: LINE, at: LATER },
        ),
      )
    : null;
};

export interface Visit {
  readonly step: Step;
  readonly accepted: boolean;
  readonly before: Standing;
  readonly after: Standing;
  readonly assigned: readonly string[];
  readonly letGo: readonly string[];
  readonly toldDeleted: boolean;
  readonly toldReopened: number;
  // The revision at which the run it has now was assigned.
  readonly assignedAt: number | null;
  readonly offered: boolean | null;
  // Whom the open approval names, before the step.
  readonly approver: Person | null;
  // Whose connection it waits for, before the step.
  readonly connects: Person | null;
  readonly givable: boolean | null;
  readonly loads: boolean;
  // Whether it records a merge, or tells of a recorded one, that is not the last close: another pull request closed without one, no earlier.
  readonly late: boolean;
}

interface RecordedClose {
  // Null: a merge that a happening told, and no step recorded yet.
  readonly at: Date | null;
  readonly merged: boolean;
}

type RecordedCloses = ReadonlyMap<Repo, RecordedClose>;

// The last close of each pull request and its time on GitHub, by the steps alone. A merge is the last thing that happens to one, also when it is told first: a close without one that is recorded afterwards came before it.
const closesAfterStep = (
  closes: RecordedCloses,
  step: Step,
  now: Date,
  owned: readonly (Repo | null)[],
): RecordedCloses => {
  const told = closedBy(step);

  if (told) {
    return owned.includes(told) && !closes.get(told)?.merged
      ? new Map(closes).set(told, { at: null, merged: true })
      : closes;
  }

  if (step.kind !== 'pr-closed' && step.kind !== 'pr-reopened') {
    return closes;
  }

  const known = closes.get(step.repo);

  if (!owned.includes(step.repo) || (known?.merged && known.at)) {
    return closes;
  }

  if (known?.merged && step.kind === 'pr-closed' && !step.merged) {
    return closes;
  }

  const next = new Map(closes);

  if (step.kind === 'pr-closed') {
    next.set(step.repo, { at: closedAt(step, now), merged: step.merged });
  } else {
    next.delete(step.repo);
  }

  return next;
};

// In the same second, the close without a merge counts as the last one.
const mergesLate = (closes: RecordedCloses, step: Step, now: Date): boolean => {
  const closed = closedBy(step);
  const told = closed && closes.get(closed);
  const at =
    step.kind === 'pr-closed' && step.merged
      ? closedAt(step, now)
      : told?.merged
        ? told.at
        : null;

  return (
    at !== null &&
    [...closes.values()].some(
      (each) => !each.merged && each.at !== null && each.at >= at,
    )
  );
};

export const visitsOf = async (walk: Walk): Promise<readonly Visit[]> => {
  const world: World = {
    task: opened(walk.start),
    now: START,
    runs: 0,
    holds: 0,
    revisionOf: new Map(),
    stationOf: new Map(),
    attempts: new Map(),
    lastRun: null,
  };
  const visits: Visit[] = [];
  let closes: RecordedCloses = new Map();
  const remember = (events: readonly DomainEvent[]): readonly string[] => {
    const assigned = events.flatMap((event) =>
      event instanceof TaskRunAssigned ? [event.runId.value] : [],
    );

    for (const run of assigned) {
      world.revisionOf.set(run, world.task.revision.value);
      world.stationOf.set(run, world.task.stationId);
    }

    world.lastRun = world.task.currentRunId ?? world.lastRun;

    return assigned;
  };

  world.task = await handedToRun(servicesOf(world).dispatch, world.task, LINE);
  remember(world.task.pullEvents());

  for (const step of stepsOf(walk)) {
    world.now = new Date(world.now.getTime() + STEP_MS);

    const before = world.task;
    const approval = before.openAsk?.approval;
    const connection = before.openAsk?.connectionAsk;
    let accepted = true;

    try {
      world.task = await applied(world, step);
    } catch (error) {
      if (!refused(error)) {
        throw error;
      }
      accepted = false;
    }

    const after = world.task;
    const events = accepted ? after.pullEvents() : [];
    const run = after.currentRunId;

    visits.push({
      step,
      accepted,
      before: standingOf(before),
      after: standingOf(after),
      assigned: remember(events),
      letGo: events.flatMap((event) =>
        event instanceof TaskRunDetached || event instanceof TaskRunEnded
          ? [event.runId.value]
          : [],
      ),
      toldDeleted: events.some((event) => event instanceof TaskDeleted),
      toldReopened: events.filter((event) => event instanceof TaskReopened)
        .length,
      assignedAt: run && (world.revisionOf.get(run.value) ?? null),
      offered: offeredTo(before, step),
      approver:
        approval?.open && approval.askedOf ? nameOf(approval.askedOf) : null,
      connects:
        connection && !connection.met ? nameOf(connection.personId) : null,
      givable: givable(after),
      loads: loadable(after),
      late: mergesLate(closes, step, world.now),
    });
    closes = closesAfterStep(
      closes,
      step,
      world.now,
      standingOf(before).pullRequests.map((each) => each.repo),
    );
  }

  return visits;
};

// The pull request whose close the merge tells of.
const closedBy = (step: Step): Repo | null =>
  step.kind === 'happening' && step.which === 'merged' ? step.closes : null;

// A merge waits while another pull request of the task is open, and moves nothing twice.
export const mergeWaits = ({ step, before }: Visit): boolean => {
  const closed = closedBy(step);

  return (
    closed !== null &&
    !before.pullRequests.some(
      (each) => each.repo === closed && each.closeRouted,
    ) &&
    before.pullRequests.some((each) => !each.settled && each.repo !== closed)
  );
};

const actsOnHappening = (visit: Visit): boolean => {
  const { step, before } = visit;
  const closed = closedBy(step);

  return (
    step.kind === 'happening' &&
    before.station !== 'completed' &&
    before.hold === null &&
    !mergeWaits(visit) &&
    !before.pullRequests.some(
      (each) => closed !== null && each.repo === closed && each.closeRouted,
    )
  );
};

export const reacts = (visit: Visit): boolean =>
  actsOnHappening(visit) && !visit.late;

// The last close decides, so a merge from before it moves nothing.
export const comesTooLate = (visit: Visit): boolean =>
  actsOnHappening(visit) && visit.late;

import type {
  AttachmentResponseDto,
  ChangeStackResponseDto,
  LatestChangeStackResponseDto,
  NoteResponseDto,
  RunNotesResponseDto,
  RunStationResponseDto,
  StationResponseDto,
  TaskResponseDto,
  TaskRunResponseDto,
  TaskTraceResponseDto,
  TeamRunResponseDto,
  TraceNodeResponseDto,
  TraceStationResponseDto,
} from '@/lib/api';
import { nonEmpty } from '@/lib/non-empty';
import { perWorld, world } from '@/mocks/world';
import { foldedAround } from '@/mocks/world/folded-visits';
import {
  pastTaskOf,
  pastTeamRuns,
  teamOfPastTask,
} from '@/mocks/world/past-work';
import { SAM } from '@/mocks/world/people';
import { egressEnforcementOf, errorsIn } from '@/mocks/world/run-network';
import {
  answerStackQuestion,
  changeStacksOf,
  endOf,
  finished,
  notesOfRun,
  type StoryNote,
  PREPARE_MS,
  PUBLISH_MS,
  runsOfAnyTask,
  storyNoteOf,
  storyOf,
  timedSteps,
} from '@/mocks/world/run-stories';
import { runStationOf } from '@/mocks/world/stations';
import {
  type MockAsk,
  seenByTheViewer,
  stationsAmong,
  type StationsFacts,
} from '@/mocks/world/waiting-for-you';
import {
  addedIn,
  PUSH_CHANGE_STACKS,
  removedIn,
} from '@/mocks/world/work-changes';
import type { NoteScript, RunStory } from '@/mocks/world/work-stories';

export { answerStackQuestion, changeStacksOf };

const SECOND = 1_000;

type Located = {
  readonly teamId: string;
  readonly task: TaskResponseDto;
  readonly run: TaskRunResponseDto;
};

type Placed = {
  readonly line: { readonly id: string; readonly name: string };
  readonly station: StationResponseDto;
};

const tasksOf = (teamId: string): TaskResponseDto[] =>
  world().tasks[teamId] ?? [];

const runsOf = (taskId: string): TaskRunResponseDto[] => runsOfAnyTask(taskId);

export const newTask = (
  over: Pick<TaskResponseDto, 'id' | 'stationId' | 'title' | 'description'> &
    Partial<TaskResponseDto>,
): TaskResponseDto => ({
  revision: 0,
  attachments: [],
  createdAt: new Date().toISOString(),
  progress: null,
  awaitingReview: null,
  waitingForYou: false,
  yourMessage: 'message',
  finished: false,
  pullRequests: [],
  createdBy: SAM,
  assignee: null,
  note: null,
  source: null,
  origin: 'person',
  hold: null,
  runNotStarted: null,
  handMoves: [],
  blockedBy: [],
  blocks: [],
  related: [],
  blockable: false,
  startsOver: false,
  configurationChanged: [],
  ...over,
});

export const findTask = (
  teamId: string,
  taskId: string,
): TaskResponseDto | undefined =>
  tasksOf(teamId).find((each) => each.id === taskId);

export const readableTask = (
  teamId: string,
  taskId: string,
): TaskResponseDto | undefined =>
  findTask(teamId, taskId) ??
  (teamOfPastTask(taskId) === teamId ? pastTaskOf(taskId) : undefined);

export const locateRun = (
  teamId: string,
  runId: string,
): Located | undefined => {
  for (const task of tasksOf(teamId)) {
    const run = (world().runs[task.id] ?? []).find((each) => each.id === runId);
    if (run) {
      return { teamId, task, run };
    }
  }

  const past = pastTeamRuns(teamId).find((each) => each.id === runId);
  const task =
    past !== undefined && past.taskId !== null && past.taskId !== ''
      ? pastTaskOf(past.taskId)
      : undefined;
  const run = task
    ? runsOf(task.id).find((each) => each.id === runId)
    : undefined;

  return task && run ? { teamId, task, run } : undefined;
};

export const placeStation = (
  teamId: string,
  stationId: string,
): Placed | undefined => {
  for (const line of world().lines[teamId] ?? []) {
    const station = line.stations.find((each) => each.id === stationId);
    if (station) {
      return { line, station };
    }
  }

  return undefined;
};

const stationsOfTeam = (teamId: string): StationsFacts =>
  stationsAmong(...(world().lines[teamId] ?? []).map((line) => line.stations));

const askOf = (task: TaskResponseDto): MockAsk => {
  const runs = world().runs[task.id] ?? [];
  const conversationId = task.awaitingReview?.conversationId;
  const asking =
    runs.find((each) => each.review?.conversationId === conversationId) ??
    runs.at(0);
  const opening = asking
    ? storyOf(asking.id).notes.findLast((note) => note.kind === 'asked')
    : undefined;

  return {
    approval: opening?.approval?.status === 'pending',
    asksTheViewer:
      opening?.approval?.askedOf?.id === SAM.id ||
      (opening?.connection?.met === false &&
        opening.connection.personId === SAM.id),
  };
};

export const seenAgain = (teamId: string, taskId: string): void => {
  const task = findTask(teamId, taskId);

  if (task) {
    seenByTheViewer(
      task,
      world().runs[taskId] ?? [],
      stationsOfTeam(teamId),
      askOf(task),
    );
  }
};

perWorld(() => {
  for (const [teamId, tasks] of Object.entries(world().tasks)) {
    for (const task of tasks ?? []) {
      seenAgain(teamId, task.id);
    }
  }
});

export const runStationIn = (
  teamId: string,
  stationId: string,
): RunStationResponseDto => {
  const line = (world().lines[teamId] ?? []).find((each) =>
    each.stations.some((station) => station.id === stationId),
  );

  return runStationOf(line?.stations ?? [], stationId);
};

const coreTeamRuns = (teamId: string): TeamRunResponseDto[] =>
  tasksOf(teamId).flatMap((task) =>
    (world().runs[task.id] ?? []).map((run) => ({
      ...run,
      taskId: task.id,
      taskTitle: task.title,
      taskDescription: task.description,
    })),
  );

export const teamRunsOf = (teamId: string): TeamRunResponseDto[] =>
  [...coreTeamRuns(teamId), ...pastTeamRuns(teamId)].sort(
    (a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt),
  );

const conversationNotes = perWorld(
  (): Record<string, NoteResponseDto[]> => ({}),
);

const usage = perWorld(() => ({ unknown: false }));

export const makeUsageUnknown = (): void => {
  usage().unknown = true;
};

const noteOf = (
  located: Located,
  script: NoteScript,
  position: number,
): NoteResponseDto => ({
  ...storyNoteOf(located.run, script),
  position,
});

const briefingOf = (located: Located, story: RunStory): string => {
  const placed = located.run.station
    ? placeStation(located.teamId, located.run.station.id)
    : undefined;
  const name = placed?.station.name ?? 'Station';
  const role = [
    `You are the ${name} station of the ${placed?.line.name ?? ''} line.`,
    placed?.station.description ?? '',
  ]
    .join(' ')
    .trim();
  const task = [located.task.title, located.task.description]
    .filter(Boolean)
    .join('\n\n');

  return [
    `## ${name}\n\n${role}`,
    `## The task\n\n${task}`,
    ...(nonEmpty(story.before)
      ? [`## What came before\n\n${story.before}`]
      : []),
  ].join('\n\n');
};

const storyNotes = perWorld(() => new Map<string, StoryNote[]>());

const storyNotesOf = (run: TaskRunResponseDto): StoryNote[] => {
  const known = storyNotes().get(run.id);

  if (known) {
    return known;
  }

  const notes = notesOfRun(run);
  storyNotes().set(run.id, notes);
  return notes;
};

const earlierElsewhere = (located: Located): NoteResponseDto[] => {
  const earlier = runsOfAnyTask(located.task.id)
    .filter(
      (run) =>
        run.startedAt < located.run.startedAt &&
        run.station?.id !== located.run.station?.id,
    )
    .sort((one, other) => one.startedAt.localeCompare(other.startedAt))
    .flatMap(storyNotesOf);

  return earlier.map((note, at) => ({
    ...note,
    position: at - earlier.length,
  }));
};

const LATER_FROM = 1_000;

const laterElsewhere = (located: Located): NoteResponseDto[] =>
  runsOfAnyTask(located.task.id)
    .filter(
      (run) =>
        run.startedAt > located.run.startedAt &&
        run.station?.id !== located.run.station?.id,
    )
    .sort((one, other) => one.startedAt.localeCompare(other.startedAt))
    .flatMap(storyNotesOf)
    .map((note, at) => ({ ...note, position: LATER_FROM + at }));

export const conversationOf = (located: Located): RunNotesResponseDto => {
  const story = storyOf(located.run.id);
  const scripted = story.notes.map((script, position) =>
    noteOf(located, script, position),
  );
  const added = conversationNotes()[located.run.id] ?? [];

  return {
    runId: located.run.id,
    taskId: located.task.id,
    title: located.task.title,
    description: located.task.description,
    attachments: located.task.attachments,
    station: located.run.station,
    createdAt: located.run.startedAt,
    briefing: briefingOf(located, story),
    progress: located.run.progress,
    latestRun: {
      id: located.run.id,
      state: located.run.state,
      progress: located.run.progress,
      waitingForYou: located.run.waitingForYou,
      yourMessage: located.run.yourMessage,
      stoppableByYou: located.run.stoppableByYou,
    },
    notes: [...scripted, ...added],
    folded: foldedAround(
      located.task.id,
      [...earlierElsewhere(located), ...laterElsewhere(located)],
      [],
    ),
    spend: !finished(located.run)
      ? null
      : usage().unknown
        ? { known: false, reason: 'journal-unreadable' }
        : story.spend,
  };
};

export const addMessage = (
  located: Located,
  body: string,
  attachments: AttachmentResponseDto[],
): void => {
  const notes = conversationNotes();
  const before = conversationOf(located).notes.length;

  notes[located.run.id] = [
    ...(notes[located.run.id] ?? []),
    {
      ...noteOf(located, { kind: 'message', body }, before),
      at: new Date().toISOString(),
      attachments,
      author: SAM,
    },
  ];
};

const node = (
  over: Partial<Omit<TraceNodeResponseDto, 'startedAt'>> & {
    id: string;
    name: string;
    startedAt: number;
    ms: number;
  },
): TraceNodeResponseDto => ({
  kind: 'phase',
  category: 'agent',
  spend: null,
  step: null,
  place: null,
  span: null,
  connection: null,
  egressEnforcement: null,
  children: [],
  ...over,
  startedAt: new Date(over.startedAt).toISOString(),
});

const stepNodes = (
  run: TaskRunResponseDto,
  story: RunStory,
): TraceNodeResponseDto[] =>
  timedSteps(run, story).map((step, index) =>
    node({
      id: `${run.id}:${index + 1}`,
      kind: 'step',
      name: step.text,
      startedAt: Date.parse(step.startedAt),
      ms: step.ms,
      category: step.status === 'failed' ? 'failed' : 'agent',
      step,
      place: index,
    }),
  );

const connectionNodes = (
  run: TaskRunResponseDto,
  from: number,
): TraceNodeResponseDto[] =>
  errorsIn(run.id).map((connection, index) =>
    node({
      id: `${run.id}:connection:${index}`,
      kind: 'connection',
      name: connection.host,
      category: 'failed',
      startedAt: from + index * SECOND,
      ms: connection.count * 200,
      connection,
    }),
  );

const withConnections = (
  run: TaskRunResponseDto,
  steps: TraceNodeResponseDto[],
): TraceNodeResponseDto[] => {
  const first = steps.at(0);
  const rest = steps.slice(1);

  if (!first) {
    return steps;
  }

  const startedAt = Date.parse(first.startedAt);

  return [
    {
      ...first,
      children: [...first.children, ...connectionNodes(run, startedAt)],
    },
    ...rest,
  ];
};

const runNode = (run: TaskRunResponseDto): TraceNodeResponseDto => {
  const story = storyOf(run.id);
  const from = Date.parse(run.startedAt);
  const to = endOf(run);
  const ms = Math.max(to - from, PREPARE_MS + PUBLISH_MS + SECOND);
  const done = finished(run);
  const turnMs = ms - PREPARE_MS - (done ? PUBLISH_MS : 0);
  const spend: TraceNodeResponseDto['spend'] =
    done && usage().unknown
      ? { known: false }
      : story.spend && {
          known: true,
          totalCost: story.spend.totalCost,
          meteredCost: story.spend.meteredCost,
          currency: story.spend.currency,
        };

  return node({
    id: `run:${run.id}`,
    kind: 'run',
    name: run.station?.name ?? 'Run',
    startedAt: from,
    ms,
    category: run.state === 'failed' ? 'failed' : 'agent',
    spend,
    egressEnforcement: egressEnforcementOf(run.id),
    children: [
      node({
        id: `${run.id}:prepare`,
        name: 'Prepare',
        category: 'overhead',
        startedAt: from,
        ms: PREPARE_MS,
      }),
      node({
        id: `${run.id}:turn`,
        name: `Turn · ${run.harness}`,
        startedAt: from + PREPARE_MS,
        ms: turnMs,
        spend,
        children: withConnections(run, stepNodes(run, story)),
      }),
      ...(done
        ? [
            node({
              id: `${run.id}:publish`,
              name: 'Publish',
              category: 'overhead',
              startedAt: to - PUBLISH_MS,
              ms: PUBLISH_MS,
            }),
          ]
        : []),
    ],
  });
};

const flattened = (nodes: readonly TraceNodeResponseDto[]) => {
  const all: TraceNodeResponseDto[] = [];
  const walk = (each: TraceNodeResponseDto) => {
    all.push(each);
    each.children.forEach(walk);
  };
  nodes.forEach(walk);
  return all;
};

const oldestFirst = (runs: readonly TaskRunResponseDto[]) =>
  [...runs].sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt));

export const taskTraceOf = (taskId: string): TaskTraceResponseDto => {
  const runs = oldestFirst(runsOf(taskId));
  const roots = runs.map(runNode);
  const nodes = flattened(roots);
  const first = runs.at(0);
  const last = runs.at(-1);

  return {
    startedAt: first?.startedAt ?? null,
    ms: first && last ? endOf(last) - Date.parse(first.startedAt) : 0,
    rows: nodes.length,
    errors: nodes.filter((each) => each.category === 'failed').length,
    roots,
  };
};

const traceStation = (
  station: TaskRunResponseDto['station'],
): TraceStationResponseDto | null =>
  station
    ? {
        stationId: station.id,
        name: station.name,
        color: station.color,
        position: station.position,
        count: station.count,
      }
    : null;

export type TracedTask = {
  readonly title: string;
  readonly input: string | null;
  readonly station: TraceStationResponseDto | null;
  readonly stations: ReadonlyMap<string, TraceStationResponseDto>;
  readonly outputs: ReadonlyMap<string, string>;
};

export const tracedTaskOf = (
  teamId: string,
  taskId: string,
): TracedTask | null => {
  const task = readableTask(teamId, taskId);

  if (!task) {
    return null;
  }

  const runs = oldestFirst(runsOf(task.id));
  const stations = runs
    .map((run) => traceStation(run.station))
    .filter((each): each is TraceStationResponseDto => each !== null);

  return {
    title: task.title,
    input: task.description?.split('\n')[0] ?? null,
    station: traceStation(runs.at(-1)?.station ?? null),
    stations: new Map(stations.map((each) => [each.stationId, each])),
    outputs: new Map(
      runs.flatMap((run) => {
        const output = storyOf(run.id).output;
        return nonEmpty(output) ? [[run.id, output] as const] : [];
      }),
    ),
  };
};

export const taskChangeStacksOf = (
  taskId: string,
): ChangeStackResponseDto[] => {
  const newestFirst = [
    ...(PUSH_CHANGE_STACKS[taskId] ?? []),
    ...oldestFirst(runsOf(taskId))
      .reverse()
      .flatMap((run) => changeStacksOf(run.id)),
  ];
  const seen = new Set<string | null>();

  return newestFirst
    .filter((stack) => {
      if (seen.has(stack.repository)) {
        return false;
      }
      seen.add(stack.repository);
      return true;
    })
    .reverse();
};

export const latestChangeStackOf = (
  taskId: string,
): LatestChangeStackResponseDto | null => {
  const run = oldestFirst(runsOf(taskId))
    .reverse()
    .find((each) => changeStacksOf(each.id).length > 0);

  if (!run) {
    return null;
  }

  const stacks = changeStacksOf(run.id);
  const only = stacks.length === 1 ? stacks[0] : undefined;

  return {
    repository: only?.repository ?? null,
    state: stacks.some((each) => each.state === 'generating')
      ? 'generating'
      : 'ready',
    checkStatus: only?.check?.status ?? null,
    added: stacks.reduce((sum, each) => sum + addedIn(each), 0),
    removed: stacks.reduce((sum, each) => sum + removedIn(each), 0),
    waitsFor: null,
  };
};

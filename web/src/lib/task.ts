import type {
  StationResponseDto,
  TaskHandMoveResponseDto,
  TaskResponseDto,
} from '@/lib/api';
import { formatDate } from '@/lib/date-format';
import { nonEmpty } from '@/lib/non-empty';
import { stationShare } from '@/lib/station';
import { teamPath } from '@/lib/team';
import type { TooltipNote } from '@/lib/tooltip-note';

export type Task = TaskResponseDto;

export type NewTask = {
  readonly title: string;
  readonly description: string;
  readonly attachments: string[];
};

export const taskPath = (
  slug: string,
  teamId: string,
  taskId: string,
): string => `${teamPath(slug, teamId)}/tasks/${taskId}`;

export const taskUrl = (
  origin: string,
  slug: string | undefined,
  teamId: string | undefined,
  taskId: string,
  currentPath: string,
): string =>
  new URL(
    nonEmpty(slug) && nonEmpty(teamId)
      ? taskPath(slug, teamId, taskId)
      : currentPath,
    origin,
  ).href;

export const taskTracePath = (
  slug: string,
  teamId: string,
  taskId: string,
): string => `${taskPath(slug, teamId, taskId)}/trace`;

export const tasksAt = (
  tasks: readonly Task[] | undefined,
  stationId: string,
): Task[] => (tasks ?? []).filter((each) => each.stationId === stationId);

export const createdOn = (createdAt: string): string => {
  const created = new Date(createdAt);
  const thisYear = created.getFullYear() === new Date().getFullYear();

  return formatDate(created, {
    month: 'short',
    day: 'numeric',
    ...(thisYear ? {} : { year: 'numeric' }),
  });
};

type Placed = {
  readonly id: string;
  readonly kind: StationResponseDto['kind'];
};

type HandMove = TaskHandMoveResponseDto;

type Denial = NonNullable<HandMove['denial']>;

const DENIALS: Record<Denial, string> = {
  'between-work-stations': 'Only runs move it here',
  'out-of-completed': 'A completed task stays completed',
  'on-hold': 'On hold for someone else',
  blocked: 'Waits for the tasks it is blocked by',
};

const NAMES = new Intl.ListFormat('en', { type: 'conjunction' });

const handMoveTo = (task: Task, stationId: string): HandMove | undefined =>
  task.handMoves.find((each) => each.stationId === stationId);

export const mayLand = (task: Task, stationId: string): boolean =>
  handMoveTo(task, stationId)?.denial === null;

export const handMoveHint = (
  move: HandMove,
  stations: readonly { readonly id: string; readonly name: string }[],
): string | null => {
  if (move.denial) {
    return DENIALS[move.denial];
  }
  if (move.sendsBack) {
    return 'Sends it back with a reason';
  }
  if (move.reroutes) {
    return 'Reroutes this maintenance task';
  }

  const skips = new Set(move.skips);
  const skipped = stations
    .filter((each) => skips.has(each.id))
    .map((each) => each.name);

  return skipped.length > 0 ? `Skips ${NAMES.format(skipped)}` : null;
};

export const handMoveDenial = (task: {
  readonly stationId: string;
  readonly handMoves: readonly HandMove[];
}): string | null => {
  const denials = task.handMoves
    .filter((each) => each.stationId !== task.stationId)
    .map((each) => each.denial);
  const [first] = denials;

  return first && denials.every(Boolean) ? DENIALS[first] : null;
};

export type LinkedTask = Task['blockedBy'][number];

type LinkedStation = { readonly id: string; readonly color: string };

export const linkedTaskOf = (
  task: Pick<Task, 'id' | 'title' | 'stationId'>,
  teamId: string,
  stations: readonly LinkedStation[],
): LinkedTask => {
  const station = stations.find((each) => each.id === task.stationId);

  return {
    id: task.id,
    title: task.title,
    teamId,
    station:
      station === undefined
        ? null
        : {
            color: station.color,
            position: stations.indexOf(station),
            count: stations.length,
          },
  };
};

export const linkedTaskTitle = (linked: Pick<LinkedTask, 'title'>): string =>
  linked.title ?? 'A task on another team';

export const blockedByNote = (
  task: Pick<Task, 'blockedBy'>,
): TooltipNote | null =>
  task.blockedBy.length === 0
    ? null
    : {
        title: 'Blocked',
        body: 'The task starts when each blocker is completed.',
        list: {
          title: 'Blocked by',
          items: task.blockedBy.map((each) => linkedTaskTitle(each)),
        },
      };

export const blocksNote = (task: Pick<Task, 'blocks'>): TooltipNote | null =>
  task.blocks.length === 0
    ? null
    : {
        title: 'Blocking',
        body: 'Each task starts when its blockers are completed.',
        list: {
          title: 'Blocks',
          items: task.blocks.map((each) => linkedTaskTitle(each)),
        },
      };

export const blockerCandidates = (
  task: Pick<Task, 'id' | 'blockedBy' | 'blocks'>,
  board: readonly Task[],
): Task[] =>
  board.filter(
    (each) =>
      each.id !== task.id &&
      ![...task.blockedBy, ...task.blocks].some((one) => one.id === each.id),
  );

export const stopsRun = (
  stations: readonly Placed[],
  task: Task,
  stationId: string,
): boolean =>
  task.progress === 'in-progress' &&
  task.stationId !== stationId &&
  stations.find((each) => each.id === stationId)?.kind === 'completed';

type Station = Placed & { readonly name: string };

type MoveCommand = 'task.backlog' | 'task.station' | 'task.complete';

export type MoveOption = Station & {
  readonly command: MoveCommand;
  readonly share: number;
};

export const moveOptionsFor = (
  stations: readonly Station[],
  tasks: readonly Task[],
  selected: readonly string[],
): MoveOption[] => {
  const chosen = new Set(selected);
  const picked = tasks.filter((each) => chosen.has(each.id));

  if (picked.length === 0) {
    return [];
  }

  const candidates: [MoveCommand, Station | undefined][] = [
    ['task.backlog', stations.find((each) => each.kind === 'backlog')],
    ['task.station', stations.find((each) => each.kind === 'work')],
    ['task.complete', stations.find((each) => each.kind === 'completed')],
  ];

  return candidates.flatMap(([command, station]) =>
    station &&
    picked.some((each) => each.stationId !== station.id) &&
    picked.every(
      (each) => each.stationId === station.id || mayLand(each, station.id),
    )
      ? [
          {
            ...station,
            command,
            share: stationShare(
              stations.findIndex((each) => each.id === station.id),
              stations.length,
            ),
          },
        ]
      : [],
  );
};

export const placed = (
  tasks: readonly Task[],
  taskId: string,
  stationId: string,
  afterTaskId: string | null,
): Task[] => {
  const moving = tasks.find((each) => each.id === taskId);

  if (!moving) {
    return [...tasks];
  }

  const rest = tasks.filter((each) => each.id !== taskId);
  const landed = { ...moving, stationId };

  if (!nonEmpty(afterTaskId)) {
    const first = rest.findIndex((each) => each.stationId === stationId);
    const at = first === -1 ? rest.length : first;
    return [...rest.slice(0, at), landed, ...rest.slice(at)];
  }

  const after = rest.findIndex((each) => each.id === afterTaskId);
  const at = after === -1 ? rest.length : after + 1;

  return [...rest.slice(0, at), landed, ...rest.slice(at)];
};

const DRIFTED: Record<Task['configurationChanged'][number], string> = {
  image: 'the runner image',
  setup: 'a repository’s setup',
  prompt: 'the station’s prompt',
};

export const configurationChangedNote = (
  changed: Task['configurationChanged'],
): string | null => {
  if (changed.length === 0) {
    return null;
  }

  const parts = changed.map((each) => DRIFTED[each]);
  const named =
    parts.length === 1
      ? parts[0]
      : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;

  return `${named.charAt(0).toUpperCase()}${named.slice(1)} changed after this run started. Answering keeps the old run.`;
};

export const showsState = (
  task: Pick<Task, 'hold' | 'waitingForYou' | 'progress'>,
): boolean =>
  Boolean(task.hold) || task.waitingForYou || task.progress !== null;

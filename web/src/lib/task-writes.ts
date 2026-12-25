import type {
  LineResponseDto,
  LinkedTaskResponseDto,
  TaskPersonResponseDto,
  TaskResponseDto,
} from '@/lib/api';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import type { Person } from '@/lib/person';
import { type NewTask, placed } from '@/lib/task';

type OfTask = {
  readonly id: string;
  readonly teamId: string;
  readonly taskId: string;
};

type TaskMove = OfTask & {
  readonly kind: 'move';
  readonly lineId: string;
  readonly revision: number;
  readonly stationId: string;
  readonly afterTaskId: string | null;
  readonly reason?: string;
};

// The server changes the assignee or the blockers only while they are what the person saw.
type TaskAssignment = OfTask & {
  readonly kind: 'assign';
  readonly assignee: TaskPersonResponseDto | null;
  readonly was: string | null;
};

type TaskBlocking = OfTask & {
  readonly kind: 'block';
  readonly blockedBy: readonly LinkedTaskResponseDto[];
  readonly was: readonly string[];
};

type TaskDeletion = OfTask & { readonly kind: 'delete' };

type TaskAddition = OfTask & {
  readonly kind: 'add';
  readonly lineId: string;
  readonly task: TaskResponseDto;
  readonly attachments: readonly string[];
};

export type TaskWrite =
  | TaskMove
  | TaskAssignment
  | TaskBlocking
  | TaskDeletion
  | TaskAddition;

type Unsent<Write> = Write extends TaskWrite ? Omit<Write, 'id'> : never;

export type NewTaskWrite = Unsent<TaskWrite>;

export const alreadyDone = (
  write: TaskWrite,
  task: TaskResponseDto,
): boolean => {
  switch (write.kind) {
    case 'add':
      return true;
    case 'move':
      return task.stationId === write.stationId;
    case 'assign':
      return (task.assignee?.id ?? null) === (write.assignee?.id ?? null);
    case 'block': {
      const blockers = new Set(task.blockedBy.map((each) => each.id));

      return (
        blockers.size === write.blockedBy.length &&
        write.blockedBy.every((each) => blockers.has(each.id))
      );
    }
    case 'delete':
      return false;
  }
};

// A move or a block can name a task that an earlier write still has to add.
const names = (write: TaskWrite, taskId: string): boolean =>
  write.taskId === taskId ||
  (write.kind === 'move' && write.afterTaskId === taskId) ||
  (write.kind === 'block' &&
    write.blockedBy.some((each) => each.id === taskId));

export const waitsFor = (later: TaskWrite, earlier: TaskWrite): boolean =>
  later.taskId === earlier.taskId ||
  (earlier.kind === 'add' && names(later, earlier.taskId));

const written = (
  tasks: readonly TaskResponseDto[],
  write: TaskWrite,
): readonly TaskResponseDto[] => {
  switch (write.kind) {
    case 'add':
      return tasks.some((each) => each.id === write.taskId)
        ? tasks
        : [...tasks, write.task];
    case 'move':
      return placed(tasks, write.taskId, write.stationId, write.afterTaskId);
    case 'assign':
      return tasks.map((each) =>
        each.id === write.taskId ? { ...each, assignee: write.assignee } : each,
      );
    case 'block':
      return tasks.map((each) =>
        each.id === write.taskId
          ? { ...each, blockedBy: [...write.blockedBy] }
          : each,
      );
    case 'delete':
      return tasks.filter((each) => each.id !== write.taskId);
  }
};

export const withWrites = (
  tasks: TaskResponseDto[],
  writes: readonly TaskWrite[],
): TaskResponseDto[] =>
  writes.length === 0 ? tasks : [...writes.reduce(written, tasks)];

export const taskWithWrites = (
  task: TaskResponseDto,
  writes: readonly TaskWrite[],
): TaskResponseDto =>
  writes
    .filter((each) => each.taskId === task.id && each.kind !== 'delete')
    .reduce<readonly TaskResponseDto[]>(written, [task])[0] ?? task;

export const addedTask = (
  writes: readonly TaskWrite[],
  taskId: string | undefined,
): TaskResponseDto | undefined => {
  const added = writes.find(
    (each) => each.kind === 'add' && each.taskId === taskId,
  );

  return added?.kind === 'add' ? taskWithWrites(added.task, writes) : undefined;
};

// Once its first move is confirmed, a later move that was based on the same revision takes the new one.
export const basedOn = (
  later: TaskWrite,
  confirmed: TaskWrite,
  revision: number,
): TaskWrite =>
  later.kind === 'move' &&
  confirmed.kind === 'move' &&
  later.taskId === confirmed.taskId &&
  later.revision === confirmed.revision
    ? { ...later, revision }
    : later;

export const fallsWith = (later: TaskWrite, refused: TaskWrite): boolean =>
  later.taskId === refused.taskId &&
  (refused.kind === 'add' ||
    (refused.kind !== 'delete' && later.kind === refused.kind));

type Board = {
  readonly lines: readonly LineResponseDto[] | undefined;
  readonly tasks: readonly TaskResponseDto[] | undefined;
};

// A write that starts or stops an agent must not happen hours after the person asked for it.
export const mayWait = (
  write: NewTaskWrite,
  { lines, tasks }: Board,
): boolean => {
  if (write.kind === 'assign' || write.kind === 'block') {
    return true;
  }

  const runsAgent = (stationId: string) => {
    const station = lines
      ?.flatMap((line) => line.stations)
      .find((each) => each.id === stationId);

    return station === undefined || nonEmpty(station.harness);
  };

  if (write.kind === 'add') {
    return !runsAgent(write.task.stationId);
  }

  const task = tasks?.find((each) => each.id === write.taskId);
  const idle =
    task !== undefined &&
    task.progress === null &&
    task.awaitingReview === null &&
    task.hold === null &&
    task.blocks.length === 0 &&
    !tasks?.some((each) =>
      each.blockedBy.some((blocker) => blocker.id === task.id),
    );

  return idle && (write.kind === 'delete' || !runsAgent(write.stationId));
};

export const draftedTask = (input: {
  readonly id: string;
  readonly line: LineResponseDto;
  readonly stationId: string;
  readonly task: NewTask;
  readonly by: Person | null;
  readonly now: Date;
}): TaskResponseDto => {
  const { id, line, stationId, task, by, now } = input;
  const from = line.stations.findIndex((each) => each.id === stationId);

  return {
    id,
    stationId,
    revision: 0,
    title: task.title,
    description: nonEmpty(task.description) ? task.description : null,
    attachments: task.attachments,
    createdAt: now.toISOString(),
    progress: null,
    awaitingReview: null,
    waitingForYou: false,
    yourMessage: 'message',
    finished: false,
    pullRequests: [],
    createdBy: by,
    assignee: by,
    note: null,
    source: null,
    origin: 'person',
    hold: null,
    runNotStarted: null,
    handMoves: line.stations.map((each, at) => ({
      stationId: each.id,
      denial: null,
      skips: line.stations
        .slice(from + 1, Math.max(at, from + 1))
        .filter((skipped) => skipped.kind === 'work')
        .map((skipped) => skipped.id),
      sendsBack: false,
      reroutes: false,
    })),
    blockedBy: [],
    blocks: [],
    related: [],
    blockable: line.stations[from]?.kind === 'backlog',
    startsOver: false,
    configurationChanged: [],
  };
};

export const unsentWords = (unsent: number): string =>
  t('board.taskWrites.countChangesNotSentYet', { count: unsent });

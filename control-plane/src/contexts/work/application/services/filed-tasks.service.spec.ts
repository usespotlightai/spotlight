import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { LineName } from '@shared-kernel/domain/value-objects/line-name.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { TaskPlacementsPort } from '@work/application/ports/task-placements.port';
import type { CreateTask } from '@work/application/services/create-task';
import { FiledTasks } from '@work/application/services/filed-tasks.service';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { TaskVersionConflictError } from '@work/domain/exceptions/task-version-conflict.error';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import {
  lineMapOf,
  stationOf,
} from '@work/domain/value-objects/line-map.fake-spec';
import type { StationKind } from '@work/domain/value-objects/station.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-28T10:00:00.000Z');
const FIX = TaskId.of('task_fix');
const TOLD = 'A person dismissed the pattern this task fixes.';

const station = (name: string, position: number, kind: StationKind) =>
  stationOf({
    id: StationId.of(`station_${name}`),
    key: StationKey.of(name),
    name: StationName.of(name),
    position,
    kind,
  });

const BUILD = station('build', 1, 'work');

const line = lineMapOf({
  id: LineId.of('line_1'),
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
  key: LineKey.of('delivery'),
  name: LineName.of('Delivery'),
  stations: [
    station('backlog', 0, 'backlog'),
    BUILD,
    station('completed', 2, 'completed'),
  ],
});

const filed = () =>
  Task.add({
    line,
    at: BUILD.id,
    title: TaskTitle.of('Raise the default test timeout'),
    rank: TaskRank.of('i'),
    createdBy: UserId.of('user_1'),
    now: NOW,
    newId: () => FIX.value,
  });

const saying = (task: Task, text: string) =>
  task.notedByStation({
    line,
    body: TaskNoteBody.of(text),
    at: NOW,
    voice: Voice.station(),
  });

// What is stored, as the database keeps it: one saved in between refuses who read it before.
const notingWith = (others: number) => {
  let left = others;
  let latest = filed();
  let read: Task | null = null;
  const tasks = new FiledTasks(
    partial<LineMapsPort>({ findByStation: async () => line }),
    partial<TaskPlacementsPort>({}),
    partial<TaskRepository>({
      find: async (id) => {
        read = id.equals(FIX) ? latest : null;

        return read;
      },
      save: async (each) => {
        if (left > 0) {
          left -= 1;
          latest = saying(latest, 'The run ended.');
        }

        if (read !== latest) {
          throw new TaskVersionConflictError(FIX.value);
        }

        latest = each;
      },
    }),
    partial<CreateTask>({}),
    { generate: () => 'unused' },
    { now: () => NOW, sleep: async () => {} },
    { inTransaction: (work) => work() },
  );

  return {
    tasks,
    notes: () => latest.notes.map((each) => each.body.value),
  };
};

describe('noting a filed task', () => {
  it('notes it as it is by then, once, when its run wrote it in between', async () => {
    const { tasks, notes } = notingWith(1);

    expect(await tasks.note(FIX, TOLD)).toBe(true);
    expect(notes()).toEqual(['The run ended.', TOLD]);
  });

  it('says that a task that is gone was not noted', async () => {
    const { tasks, notes } = notingWith(0);

    expect(await tasks.note(TaskId.of('task_gone'), TOLD)).toBe(false);
    expect(notes()).toEqual([]);
  });

  it('gives up once others wrote it before each of three tries', async () => {
    const { tasks, notes } = notingWith(3);

    await expect(tasks.note(FIX, TOLD)).rejects.toBeInstanceOf(
      TaskVersionConflictError,
    );
    expect(notes()).not.toContain(TOLD);
  });
});

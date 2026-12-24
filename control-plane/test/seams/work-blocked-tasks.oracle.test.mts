// When a task that waits for others starts, as it hears that they were completed or deleted.
//
//   waits for a and b: a completed, b completed  // → started, with one run
//   waits for a and b: a completed, b deleted    // → stays in Backlog, and asks a person
//   the same, b was completed when it was deleted  // → started, whichever of the two it hears first
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import { ReleaseBlockedTasks } from '@work/application/events/handlers/release-blocked-tasks.handler';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { TaskBlockersChanged } from '@work/domain/events/task-blockers-changed.event';
import { TaskCompleted } from '@work/domain/events/task-completed.event';
import { TaskDeleted } from '@work/domain/events/task-deleted.event';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { deliveryLineOf } from '@work/domain/value-objects/line-map.fake-spec';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';

import { noting, saying, seen, sequences } from './histories';

const AT = new Date(Date.UTC(2026, 10, 27, 10));
const LATER = new Date(Date.UTC(2026, 10, 27, 11));
const WORKSPACE = WorkspaceId.of('ws_1');

let ids = 0;
const newId = (): string => {
  ids += 1;

  return `id_${ids}`;
};

const LINE = deliveryLineOf({
  harness: HarnessId.of('dev'),
  workspaceId: WORKSPACE,
  teamId: TeamId.of('team_1'),
  newId,
});
const opened = (title: string, blockedBy: readonly Task[] = []): Task =>
  Task.add({
    line: LINE,
    at: LINE.backlog.id,
    title: TaskTitle.of(title),
    rank: TaskRank.of('i'),
    blockedBy: blockedBy.map((each) => each.id),
    now: AT,
    newId,
  });

const BLOCKERS = { a: opened('a'), b: opened('b') } as const;
const STRANGER = opened('another task');

const OTHERS_RANK = TaskRank.of('m');

const nameOf = (id: TaskId): string => (id.equals(BLOCKERS.a.id) ? 'a' : 'b');

const EVENTS = {
  'a completed': { blocker: 'a', how: 'completed' },
  'b completed': { blocker: 'b', how: 'completed' },
  'a deleted': { blocker: 'a', how: 'deleted' },
  'b deleted': { blocker: 'b', how: 'deleted' },
  'a deleted once completed': { blocker: 'a', how: 'deleted once completed' },
  'b deleted once completed': { blocker: 'b', how: 'deleted once completed' },
  'another completed': { blocker: null, how: 'completed' },
} as const;

const NAMES = [
  'a completed',
  'b completed',
  'a deleted',
  'b deleted',
  'a deleted once completed',
  'b deleted once completed',
  'another completed',
] as const satisfies readonly (keyof typeof EVENTS)[];

oracleProperty({
  id: 'work-blocked-tasks',
  law: {
    statement:
      'A task starts once, with one run, when the last task it waits for is completed. One that was completed when it was deleted counts as completed, whichever of the two it hears first. When the last one is deleted without being completed, it stays in Backlog and asks a person. It keeps the link to a completed blocker until that one is deleted. Each time it says why it moved, or which wait ended, and announces what it still waits for. Hearing the same again, or of a task it does not wait for, changes nothing.',
    authority:
      "Decided on 2026-12-23: the deletion of a blocker that was completed starts the task as its completion would, once, whichever event comes first. task.blocking.spec.ts: 'moves to the first station of its line when the last task it waits for is completed', 'ignores a completed task it does not wait for', 'stops waiting for its last, deleted blocker, stays in Backlog, and asks its creator to start or complete it', and 'asks nobody while it still waits for other tasks', which also state the notes. release-blocked-tasks.handler.spec.ts: 'keeps the completed blocker of a task it starts, so the link stays', 'forgets a completed blocker that is deleted, and says nothing about it', and 'starts nothing twice when the same completion comes again'.",
    limits:
      'Two blockers. Not one that was moved out of Completed again before it was deleted.',
  },
  owns: [
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.blockerCompleted',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.blockerDeleted',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.blockedOnlyBy',
    'src/contexts/work/application/events/handlers/release-blocked-tasks.handler.ts#ReleaseBlockedTasks.onCompleted',
    'src/contexts/work/application/events/handlers/release-blocked-tasks.handler.ts#ReleaseBlockedTasks.onDeleted',
  ],
  histories: sequences(NAMES, 5),
  label: (events) => events.join('; ') || 'nothing',
  resolve: (events) => events,
  model: (events) => {
    let waits: string[] = ['a', 'b'];
    let done: string[] = [];
    let state = 'waits';
    let saves = 0;
    const notes: string[] = [];
    const announced: string[][] = [];

    for (const { blocker, how } of events.map((each) => EVENTS[each])) {
      if (blocker !== null && waits.includes(blocker)) {
        waits = waits.filter((each) => each !== blocker);
        done = how === 'completed' ? [...done, blocker] : done;
        state =
          waits.length > 0 ? 'waits' : how === 'deleted' ? 'asks' : 'started';
        saves += 1;
        announced.push(waits);
        if (state === 'started') {
          notes.push(
            `11: Moved to ${present(LINE.entry).name.value}. Every task it waited for is completed.`,
          );
        } else if (state === 'asks') {
          notes.push(
            `11: Its blocker “${blocker}” was deleted. Start it, or complete it.`,
          );
        } else if (how === 'deleted') {
          notes.push(
            '11: A task it waited for was deleted. It still waits for the others.',
          );
        }
      } else if (how !== 'completed' && done.includes(blocker)) {
        done = done.filter((each) => each !== blocker);
        saves += 1;
      }
    }

    return {
      waits,
      done,
      at: state === 'started' ? 'its first station' : 'Backlog',
      runs: state === 'started' ? 1 : 0,
      asks: state === 'asks',
      saves,
      notes,
      announced,
      behindOthers: state === 'started',
    };
  },
  driver: noting(async (events, observe) => {
    let task = opened('waiting', [BLOCKERS.a, BLOCKERS.b]);
    const written = task.notes.length;
    const announced: string[][] = [];

    task.pullEvents();
    let runs = 0;
    let saves = 0;
    const handler = new ReleaseBlockedTasks(
      partial<TaskRepository>({
        linkedTo: async () => [task],
        find: async () => task,
        save: async (saved: Task) => {
          task = saved;
          saves += 1;
          for (const each of saved.pullEvents()) {
            if (each instanceof TaskBlockersChanged) {
              announced.push(each.blockedBy.map(nameOf));
            }
          }
        },
      }),
      { findByStation: async () => LINE },
      {
        placementsAt: async () => [{ id: STRANGER.id, rank: OTHERS_RANK }],
      },
      {
        runIdFor: async () => {
          runs += 1;

          return RunId.of(`run_${runs}`);
        },
      },
      { inTransaction: (work) => work() },
      { now: () => LATER, sleep: async () => undefined },
    );

    for (const event of events) {
      const { blocker, how } = EVENTS[event];
      const { id, stationId, title } = blocker ? BLOCKERS[blocker] : STRANGER;

      await (how === 'completed'
        ? handler.onCompleted(new TaskCompleted(id, WORKSPACE, stationId, AT))
        : handler.onDeleted(
            new TaskDeleted(
              id,
              WORKSPACE,
              title,
              stationId,
              how === 'deleted once completed',
            ),
          ));
    }

    observe('task', {
      waits: task.blockedBy.map(nameOf),
      done: task.completedBlockers.map(nameOf),
      at: task.stationId.equals(LINE.backlog.id)
        ? 'Backlog'
        : task.stationId.equals(present(LINE.entry).id)
          ? 'its first station'
          : 'elsewhere',
      runs,
      asks: task.awaitingReview,
      saves,
      notes: task.notes
        .slice(written)
        .map((each) => `${each.at.getUTCHours()}: ${each.body.value}`),
      announced,
      behindOthers: task.rank.value > OTHERS_RANK.value,
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'task',
      'starts once the last one is completed',
      seen(observations, 'task'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 1 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'nothing is told',
      law: 'starts once the last one is completed',
      history: { enumerated: 1 },
      corrupt: saying('task', 'nothing'),
    },
  ],
});

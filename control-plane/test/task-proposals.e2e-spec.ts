import { randomUUID } from 'node:crypto';

import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { CreateTaskFromProposal } from '@work/application/events/handlers/create-task-from-proposal.handler';
import { DeleteTaskProposals } from '@work/application/events/handlers/delete-task-proposals.handler';
import type { AttachmentStorePort } from '@work/application/ports/attachment-store.port';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import { AttachmentCopies } from '@work/application/services/attachment-copies';
import { CreateTask } from '@work/application/services/create-task';
import { FilesLoader } from '@work/application/services/files-loader.service';
import { TaskProposalSet } from '@work/domain/aggregates/task-proposal-set.aggregate';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { ProposalAccepted } from '@work/domain/events/proposal-accepted.event';
import { TaskDeleted } from '@work/domain/events/task-deleted.event';
import { TaskOpened } from '@work/domain/events/task-opened.event';
import { TaskProposalVersionConflictError } from '@work/domain/exceptions/task-proposal-version-conflict.error';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import { Attachment } from '@work/domain/value-objects/attachment.vo';
import { deliveryLineOf } from '@work/domain/value-objects/line-map.fake-spec';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { ProposalOrigin } from '@work/domain/value-objects/proposal-origin.vo';
import { ProposalPlacement } from '@work/domain/value-objects/proposal-placement.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { DrizzleTaskProposalSetRepository } from '@work/infrastructure/persistence/drizzle/repositories/task-proposal-set.repository';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';
import * as schema from './support/schema';
import { insertStations } from './support/stations';
import { createTeam } from './support/team';

const NOW = new Date('2026-11-28T09:00:00.000Z');
const RUN = RunId.of('run_proposing');

let database: TestDatabase;
let context: DrizzleContext;
let tasks: DrizzleTaskRepository;
let proposalSets: DrizzleTaskProposalSetRepository;
let line: LineMap;
let owner: UserId;
const committed: DomainEvent[] = [];

const recording = {
  dispatch: async (events: readonly DomainEvent[]) =>
    context.afterCommit(() => committed.push(...events)),
};

const clock: ClockPort = { now: () => NOW, sleep: async () => {} };

const lines = (): LineMapsPort => ({
  find: async () => line,
  findByStation: async () => line,
  ofTeam: async () => [line],
  ofWorkspace: async () => [line],
  candidate: async () => {
    throw new Error('proposals read no candidate line');
  },
});

const noFiles = partial<AttachmentStorePort>({
  copy: async () => undefined,
  taken: async () => undefined,
});

const acceptances = (): CreateTaskFromProposal =>
  new CreateTaskFromProposal(
    partial<ChatRepository>({}),
    proposalSets,
    lines(),
    { placementsAt: async () => [] },
    new CreateTask(
      tasks,
      { runIdFor: async () => RunId.of(randomUUID()) },
      context,
      new FilesLoader(noFiles),
    ),
    new AttachmentCopies(noFiles),
    { generate: () => randomUUID() },
    clock,
    { defaultBranchNameOf: async () => 'main' },
    tasks,
    context,
  );

const proposing = async (): Promise<Task> => {
  const added = Task.add({
    line,
    at: line.backlog.id,
    title: TaskTitle.of('Plan the retries'),
    rank: TaskRank.of('i'),
    createdBy: owner,
    now: NOW,
    newId: () => randomUUID(),
  });

  await tasks.add(added);

  return added;
};

const proposed = (
  set: TaskProposalSet,
  title: string,
  more: {
    readonly blockedBy?: readonly number[];
    readonly blockedByTasks?: readonly TaskId[];
    readonly attachments?: readonly Attachment[];
    readonly replaces?: readonly number[];
  } = {},
): TaskProposalSet =>
  set.propose({
    by: { id: set.taskId, currentRunId: RUN },
    runId: RUN,
    placement: ProposalPlacement.of({
      lineId: line.id,
      stationId: line.backlog.id,
    }),
    title: TaskTitle.of(title),
    description: null,
    base: null,
    at: NOW,
    ...more,
  });

const startedFor = (task: Task): TaskProposalSet =>
  TaskProposalSet.start({ taskId: task.id, workspaceId: task.workspaceId });

const stored = async (task: Task): Promise<TaskProposalSet> => {
  const set = await proposalSets.find(task.id);

  if (!set) {
    throw new Error(`task ${task.id.value} has no proposals`);
  }

  return set;
};

const createdFrom = (task: Task) =>
  database.db
    .select({ id: schema.task.id, number: schema.task.proposedByNumber })
    .from(schema.task)
    .where(eq(schema.task.proposedByTaskId, task.id.value));

beforeAll(async () => {
  database = await openDatabase('task_proposals');
  context = new DrizzleContext(database.db);
  tasks = new DrizzleTaskRepository(context, recording);
  proposalSets = new DrizzleTaskProposalSetRepository(context, recording);

  const team = await createTeam(
    database.db,
    tasks,
    `proposals-${randomUUID().slice(0, 8)}`,
  );
  owner = team.owner;
  line = deliveryLineOf({
    workspaceId: team.workspaceId,
    teamId: team.teamId,
    harness: HarnessId.of('dev'),
    newId: () => randomUUID(),
  });

  await database.db.insert(schema.line).values({
    id: line.id.value,
    workspaceId: team.workspaceId.value,
    teamId: team.teamId.value,
    key: line.key.value,
    name: line.name.value,
  });
  await insertStations(
    database.db,
    line.stations.map((each) => ({
      id: each.id.value,
      workspaceId: team.workspaceId.value,
      lineId: line.id.value,
      key: each.key.value,
      name: each.name.value,
      position: each.position,
      kind: each.kind,
    })),
  );
}, 60_000);

afterAll(async () => {
  await database.close();
});

beforeEach(() => {
  committed.length = 0;
});

describe('proposals of a task, against Postgres (e2e)', () => {
  it('keeps the proposals of a task as they were proposed and decided', async () => {
    const task = await proposing();
    const file = Attachment.of({
      id: `${task.id.value}-p1-0`,
      name: 'mockup.png',
      contentType: 'image/png',
      size: 1024,
    });

    await proposalSets.save(
      proposed(
        proposed(startedFor(task), 'Back off', { attachments: [file] }),
        'Log retries',
        { blockedBy: [1], blockedByTasks: [task.id] },
      ),
    );

    const set = await stored(task);
    expect(set.version).toBe(1);
    expect(set.entryOf(1).attachments).toEqual([file]);
    expect(set.entryOf(1).runId.equals(RUN)).toBe(true);
    expect(set.entryOf(2).proposal.blockedBy.map((each) => each.value)).toEqual(
      [1],
    );
    expect(set.entryOf(2).proposal.blockedByTasks).toEqual([task.id]);

    await proposalSets.save(set.dismiss(2, NOW));

    const dismissed = await stored(task);
    expect(dismissed.version).toBe(2);
    expect(
      await context.inTransaction(() => proposalSets.findLocked(task.id)),
    ).toEqual(dismissed);
    expect(dismissed.entryOf(2).proposal.state).toBe('dismissed');
    expect(dismissed.entryOf(2).proposal.decidedAt).toEqual(NOW);
    await expect(proposalSets.save(set.dismiss(1, NOW))).rejects.toBeInstanceOf(
      TaskProposalVersionConflictError,
    );
    await expect(
      proposalSets.save(proposed(startedFor(task), 'Again')),
    ).rejects.toBeInstanceOf(TaskProposalVersionConflictError);
  });

  it('keeps which proposal replaced another, until it is restored', async () => {
    const task = await proposing();

    await proposalSets.save(
      proposed(proposed(startedFor(task), 'x'), 'Encrypt webhook secrets', {
        replaces: [1],
      }),
    );

    const replaced = await stored(task);
    expect(replaced.entryOf(1).proposal.state).toBe('replaced');
    expect(replaced.entryOf(1).proposal.replacedBy?.value).toBe(2);

    await proposalSets.save(replaced.restore(1));

    expect((await stored(task)).entryOf(1).proposal.replacedBy).toBeNull();
  });

  it('creates the task of an accepted proposal once, with its origin and the task it waits for', async () => {
    const task = await proposing();

    await proposalSets.save(
      proposed(startedFor(task), 'Back off', { blockedByTasks: [task.id] }),
    );
    await proposalSets.save((await stored(task)).accept(1, owner, NOW));

    const accepted = committed.find(
      (each): each is ProposalAccepted => each instanceof ProposalAccepted,
    );
    expect(accepted).toBeDefined();
    if (!accepted) {
      return;
    }

    await acceptances().onProposalAccepted(accepted);
    await acceptances().onProposalAccepted(accepted);

    const created = await createdFrom(task);
    expect(created.map((each) => each.number)).toEqual([1]);

    const createdId = TaskId.of(created[0]?.id ?? 'missing');
    expect((await tasks.find(createdId))?.blockedBy).toEqual([task.id]);

    const opened = committed.find(
      (each): each is TaskOpened =>
        each instanceof TaskOpened && each.taskId.equals(createdId),
    );
    expect(
      opened?.proposedIn?.equals(
        ProposalOrigin.byTask({ taskId: task.id, number: 1 }),
      ),
    ).toBe(true);

    if (!opened) {
      return;
    }

    await acceptances().onTaskOpened(opened);
    await acceptances().onTaskOpened(opened);

    const became = await stored(task);
    expect(became.entryOf(1).proposal.state).toBe('created');
    expect(became.entryOf(1).proposal.taskId).toEqual(createdId);
    expect(became.version).toBe(3);
  });

  it('deletes the proposals of a deleted task, and the task with them', async () => {
    const task = await proposing();

    await proposalSets.save(proposed(startedFor(task), 'Back off'));
    await tasks.remove((await tasks.find(task.id))?.deleted() ?? task);
    await new DeleteTaskProposals(proposalSets).on(
      new TaskDeleted(task.id, task.workspaceId),
    );

    expect(await proposalSets.find(task.id)).toBeNull();
    expect(
      await database.db
        .select()
        .from(schema.taskProposal)
        .where(eq(schema.taskProposal.taskId, task.id.value)),
    ).toEqual([]);
  });
});

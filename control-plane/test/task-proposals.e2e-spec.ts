import { randomUUID } from 'node:crypto';

import type { AgentsPort } from '@agents/application/ports/agents.port';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { itemAt } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { CreateTaskFromProposal } from '@work/application/events/handlers/create-task-from-proposal.handler';
import { DeleteTaskProposals } from '@work/application/events/handlers/delete-task-proposals.handler';
import { ReleaseBlockedTasks } from '@work/application/events/handlers/release-blocked-tasks.handler';
import type { AttachmentStorePort } from '@work/application/ports/attachment-store.port';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import { AttachmentCopies } from '@work/application/services/attachment-copies';
import { CreateTask } from '@work/application/services/create-task';
import { FilesLoader } from '@work/application/services/files-loader.service';
import { TaskRunProposer } from '@work/application/services/task-run-proposer';
import { TaskProposalSet } from '@work/domain/aggregates/task-proposal-set.aggregate';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { ProposalAccepted } from '@work/domain/events/proposal-accepted.event';
import { TaskCompleted } from '@work/domain/events/task-completed.event';
import { TaskDeleted } from '@work/domain/events/task-deleted.event';
import { TaskOpened } from '@work/domain/events/task-opened.event';
import { TaskProposalVersionConflictError } from '@work/domain/exceptions/task-proposal-version-conflict.error';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import { Attachment } from '@work/domain/value-objects/attachment.vo';
import { DismissalReason } from '@work/domain/value-objects/dismissal-reason.vo';
import { deliveryLineOf } from '@work/domain/value-objects/line-map.fake-spec';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { ProposalOrigin } from '@work/domain/value-objects/proposal-origin.vo';
import { ProposalPlacement } from '@work/domain/value-objects/proposal-placement.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { DrizzleDismissedProposalReader } from '@work/infrastructure/persistence/drizzle/readers/dismissed-proposal.reader';
import { DrizzleProposedTasks } from '@work/infrastructure/persistence/drizzle/readers/proposed-tasks.reader';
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
      { noteTask: async () => undefined },
    ),
    new AttachmentCopies(noFiles),
    { generate: () => randomUUID() },
    clock,
    { defaultBranchNameOf: async () => 'main' },
    tasks,
    context,
    partial<AgentsPort>({}),
    new DrizzleProposedTasks(context),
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

const restProposer = (): TaskRunProposer =>
  new TaskRunProposer(
    proposalSets,
    lines(),
    tasks,
    new AttachmentCopies(noFiles),
    { generate: () => randomUUID() },
    clock,
  );

const found = async (id: TaskId): Promise<Task> => {
  const task = await tasks.find(id);

  if (!task) {
    throw new Error(`task ${id.value} is gone`);
  }

  return task;
};

const stationNamed = async (id: TaskId): Promise<string | undefined> =>
  line.stationAt((await found(id)).stationId)?.name.value;

const lastAccepted = (): ProposalAccepted => {
  const accepted = committed.filter(
    (each): each is ProposalAccepted => each instanceof ProposalAccepted,
  );
  const last = itemAt(accepted, accepted.length - 1);

  if (!last) {
    throw new Error('no proposal was accepted');
  }

  return last;
};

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

  it("starts the rest of a split task at the line's first agent station, whether accepted before or after the first pull request merges (R8-11)", async () => {
    const codeReview = line.stationKeyed(StationKey.of('code-review'));

    if (!codeReview) {
      throw new Error('the delivery line has a code review station');
    }

    const split = Task.add({
      line,
      at: codeReview.id,
      title: TaskTitle.of('Incident watchers (API, then web)'),
      rank: TaskRank.of('i'),
      createdBy: owner,
      now: NOW,
      newId: () => randomUUID(),
    }).assignRun(RUN, line);
    await tasks.add(split);

    const opened = {
      kind: 'task',
      runId: RUN,
      workspaceId: split.workspaceId,
      taskId: split.id,
      stationId: codeReview.id,
      requester: null,
    } as const;
    const pullRequest = 'https://github.com/acme/tidepool/pull/217';
    await restProposer().proposeRest(opened, {
      title: TaskTitle.of('Web: show incident watchers'),
      pullRequest,
    });
    await restProposer().proposeRest(opened, {
      title: TaskTitle.of('CLI: list incident watchers'),
      pullRequest,
    });

    const set = await stored(split);
    expect(set.entryOf(1).proposal.placement.stationId).toEqual(line.entry?.id);
    expect(set.entryOf(1).proposal.blockedByTasks).toEqual([split.id]);

    await proposalSets.save(set.accept(1, owner, NOW));
    await acceptances().onProposalAccepted(lastAccepted());

    const early = TaskId.of(
      (await createdFrom(split)).find((each) => each.number === 1)?.id ??
        'missing',
    );
    expect(await stationNamed(early)).toBe('Backlog');
    expect((await found(early)).blockedBy).toEqual([split.id]);

    await tasks.save(
      (await found(split.id)).moveTo(
        line,
        line.completed.id,
        TaskRank.of('i'),
        {
          line,
          body: TaskNoteBody.movedTo(line.completed.name),
          at: NOW,
          voice: Voice.person(owner),
        },
        { mover: owner },
      ),
    );
    const completed = committed.find(
      (each): each is TaskCompleted =>
        each instanceof TaskCompleted && each.taskId.equals(split.id),
    );
    if (!completed) {
      throw new Error('the split task did not complete');
    }

    await new ReleaseBlockedTasks(
      tasks,
      lines(),
      { placementsAt: async () => [] },
      { runIdFor: async () => RunId.of(randomUUID()) },
      context,
      clock,
    ).onCompleted(completed);

    expect(await stationNamed(early)).toBe('Triage');
    expect((await found(early)).blockedBy).toEqual([]);

    await proposalSets.save((await stored(split)).accept(2, owner, NOW));
    await acceptances().onProposalAccepted(lastAccepted());

    const late = TaskId.of(
      (await createdFrom(split)).find((each) => each.number === 2)?.id ??
        'missing',
    );
    expect(await stationNamed(late)).toBe('Triage');
    expect((await found(late)).blockedBy).toEqual([]);
  });

  it('deletes the proposals of a deleted task, and the task with them', async () => {
    const task = await proposing();

    await proposalSets.save(proposed(startedFor(task), 'Back off'));
    await tasks.remove(
      (await tasks.find(task.id))?.deleted(line, new Date()) ?? task,
    );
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

  it('lists what a team turned down with the reason, without what stays in a private chat', async () => {
    const task = await proposing();
    const inChat = async (
      scope: 'main' | 'private',
      title: string,
      decidedAt: string,
    ) => {
      const id = randomUUID();

      await database.db.insert(schema.chat).values({
        id,
        workspaceId: line.workspaceId.value,
        teamId: line.teamId.value,
        startedById: owner.value,
        agentId: randomUUID(),
        scope,
        title: 'Juno',
      });
      await database.db.insert(schema.chatMessage).values({
        chatId: id,
        position: 0,
        kind: 'proposed',
        body: '',
        at: NOW,
        runId: 'run_1',
        proposal: {
          lineId: line.id.value,
          stationId: line.backlog.id.value,
          title,
          description: 'Nothing calls it.',
          base: null,
          state: 'dismissed',
          taskId: null,
          decidedAt,
          dismissedBecause: 'We still need it',
        },
      });
    };

    await proposalSets.save(
      proposed(
        proposed(startedFor(task), 'Drop the cache'),
        'Still open',
      ).dismiss(
        1,
        new Date(NOW.getTime() + 60_000),
        DismissalReason.of('Too risky'),
      ),
    );
    await inChat('main', 'Drop the old login', '2100-01-01T00:00:00.000Z');
    await inChat('private', 'Only for me', '2100-01-02T00:00:00.000Z');

    const reader = new DrizzleDismissedProposalReader(database.db);
    const [first, ...rest] = await reader.ofTeam(line.teamId, null, 50);

    expect(first).toEqual({
      title: 'Drop the old login',
      description: 'Nothing calls it.',
      dismissedAt: new Date('2100-01-01T00:00:00.000Z'),
      because: 'We still need it',
    });
    expect(rest).toContainEqual(
      expect.objectContaining({
        title: 'Drop the cache',
        because: 'Too risky',
      }),
    );
    expect(rest.map((each) => each.title)).not.toContain('Still open');
    expect(await reader.ofTeam(line.teamId, null, 1)).toEqual([first]);
    expect(await reader.ofTeam(TeamId.of(randomUUID()), null, 50)).toEqual([]);

    // By when they were proposed, not by when they were turned down.
    const titlesBefore = async (time: Date) =>
      (await reader.ofTeam(line.teamId, time, 50)).map((each) => each.title);

    expect(await titlesBefore(new Date(NOW.getTime() + 1))).toEqual(
      expect.arrayContaining(['Drop the old login', 'Drop the cache']),
    );
    expect(await titlesBefore(NOW)).not.toContain('Drop the old login');
    expect(await titlesBefore(NOW)).not.toContain('Drop the cache');

    await proposalSets.save((await stored(task)).restore(1));

    expect(
      (await stored(task)).entryOf(1).proposal.dismissedBecause,
    ).toBeNull();
  });
});

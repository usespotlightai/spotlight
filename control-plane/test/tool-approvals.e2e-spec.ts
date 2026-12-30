import { randomUUID } from 'node:crypto';

import { DrizzlePersonReader } from '@identity/infrastructure/persistence/drizzle/readers/person.reader';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { TaskVersionConflictError } from '@work/domain/exceptions/task-version-conflict.error';
import { ApprovalIntent } from '@work/domain/value-objects/approval-intent.vo';
import { ApprovalNeeded } from '@work/domain/value-objects/approval-needed.vo';
import { ApprovalSubject } from '@work/domain/value-objects/approval-subject.vo';
import { CalledTool } from '@work/domain/value-objects/called-tool.vo';
import { HarnessPermission } from '@work/domain/value-objects/harness-permission.vo';
import { NotePosition } from '@work/domain/value-objects/note-position.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { everybodyActs } from '@work/domain/value-objects/team-actors.fake-spec';
import { TeamStanding } from '@work/domain/value-objects/team-standing.vo';
import { ToolCall } from '@work/domain/value-objects/tool-call.vo';
import { ToolInputs } from '@work/domain/value-objects/tool-inputs.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { DrizzleTaskReader } from '@work/infrastructure/persistence/drizzle/readers/task.reader';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { and, eq, isNotNull, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';
import { aRunOf } from './support/run-ended';
import * as schema from './support/schema';
import { createTeam } from './support/team';

const MEMBER = TeamStanding.of({
  seesTeam: true,
  actsOnTeam: true,
  memberOfTeam: true,
});

const NOW = new Date('2026-01-02T03:04:05.000Z');

const NEEDED = ApprovalNeeded.of(
  'linear.comment',
  'It posts publicly, under the team’s name.',
);

const CALL = ApprovalSubject.toolCall(
  ToolCall.of(
    Tool.of('linear.comment'),
    ToolInputs.of({ issue: 'ENG-12', body: 'Fixed.' }),
  ),
);

let database: TestDatabase;
let db: DrizzleDatabase;
let tasks: DrizzleTaskRepository;

beforeAll(async () => {
  database = await openDatabase('tool_approvals');
  db = database.db;
  tasks = new DrizzleTaskRepository(new DrizzleContext(db), {
    dispatch: async () => {},
  });
}, 60_000);

afterAll(async () => {
  await database.close();
});

const readBack = async (task: Task): Promise<Task> => {
  const found = await tasks.find(task.id);

  if (!found) {
    throw new Error('the task that was just saved could not be read back');
  }

  return found;
};

const withCurrentRun = (task: Task, runId: RunId): Task =>
  Task.rehydrate({ ...task, currentRunId: runId });

describe('an approval a run asked for', () => {
  const asking = async (subject: ApprovalSubject = CALL) => {
    const { list, owner, teamId } = await createTeam(
      db,
      tasks,
      `approvals-${randomUUID()}`,
    );
    const runId = RunId.of(randomUUID());

    await aRunOf(db, {
      id: runId.value,
      workspaceId: list.workspaceId.value,
      taskId: list.id.value,
    });
    await tasks.save(
      list.closeConversation({
        line: null,
        body: TaskNoteBody.of('Set up.'),
        at: NOW,
        voice: Voice.station(),
      }),
    );

    const closed = await readBack(list);

    await tasks.save(
      withCurrentRun(closed, runId).clearFor(
        subject,
        NEEDED,
        {
          line: null,
          body: TaskNoteBody.of('Approve linear.comment?'),
          at: NOW,
          voice: Voice.station(runId),
        },
        runId,
        null,
      ).task,
    );

    return { task: await readBack(closed), owner, runId, teamId };
  };

  it('is read for the board with the question it asks, so the server can tell whom it waits for', async () => {
    const { task, teamId } = await asking();
    const board = new DrizzleTaskReader(
      db,
      new DrizzlePersonReader(new DrizzleContext(db)),
      {
        progressOf: async () => [],
      },
    );

    const found = await board.findInTeam(teamId, task.id);

    expect(found?.awaitingReview?.ask?.approval).toEqual({
      open: true,
      askedOf: null,
    });
  });

  it('is read back with the call it is for, still open', async () => {
    const { task } = await asking();
    const current = task.approvalFor(CALL);

    expect(current?.approval.open).toBe(true);
    expect(current?.approval.because).toBe(NEEDED.because);
    expect(task.awaitingReview).toBe(true);
  });

  it('is read back as a harness permission, which a tool named like it does not match', async () => {
    const permission = ApprovalSubject.harnessPermission(
      HarnessPermission.asked({
        harness: HarnessId.of('claude-code'),
        kind: 'execute',
        title: 'git push',
        input: { command: 'git push' },
        tool: null,
      }),
    );
    const { task } = await asking(permission);
    const current = task.approvalFor(permission);

    expect(current?.approval.subject.kind).toBe('harness-permission');
    expect(current?.approval.subject.name).toBe('claude-code execute');
    expect(
      task.approvalFor(
        ApprovalSubject.toolCall(
          ToolCall.of(
            Tool.of('claude-code.execute'),
            ToolInputs.of({
              title: 'git push',
              input: '{"command":"git push"}',
            }),
          ),
        ),
      ),
    ).toBeNull();
  });

  it('is read back with the MCP tool a harness permission names', async () => {
    const permission = ApprovalSubject.harnessPermission(
      HarnessPermission.asked({
        harness: HarnessId.of('claude-code'),
        kind: 'other',
        title: 'mcp__linear__create_issue',
        input: { title: 'Queue stuck' },
        tool: CalledTool.of({ server: 'linear', tool: 'create_issue' }),
      }),
    );
    const { task } = await asking(permission);

    expect(task.approvalFor(permission)?.approval.subject.tool).toEqual({
      server: 'linear',
      tool: 'create_issue',
    });
  });

  it('matches nothing where the run would send something else', async () => {
    const { task } = await asking();

    expect(
      task.approvalFor(
        ApprovalSubject.toolCall(
          ToolCall.of(
            Tool.of('linear.comment'),
            ToolInputs.of({ issue: 'ENG-12', body: 'Something else.' }),
          ),
        ),
      ),
    ).toBeNull();
  });

  it('is read back approved, claimed by the call, and returned when the call fails', async () => {
    const { task, owner, runId } = await asking();
    const at = task.approvalFor(CALL)?.at ?? NotePosition.of(0);

    await tasks.save(
      task.answerAs(
        { person: owner, team: MEMBER, actors: everybodyActs },
        at,
        {
          line: null,
          body: TaskNoteBody.of('Approved.'),
          at: NOW,
          voice: Voice.person(owner),
        },
        'approved',
      ),
    );

    const approved = await readBack(task);
    expect(approved.approvalFor(CALL)?.approval.grants).toBe(true);
    expect(approved.approvalFor(CALL)?.approval.decided?.by.value).toBe(
      owner.value,
    );
    expect(approved.approvalFor(CALL)?.approval.decided?.reason).toBe(
      'Approved.',
    );

    const { task: claimed, check } = withCurrentRun(approved, runId).clearFor(
      CALL,
      NEEDED,
      {
        line: null,
        body: TaskNoteBody.of('Approve linear.comment?'),
        at: NOW,
        voice: Voice.station(runId),
      },
      runId,
      null,
    );
    expect(check.kind).toBe('approved');
    await tasks.save(claimed);

    const spent = await readBack(approved);
    expect(spent.approvalFor(CALL)?.approval.grants).toBe(false);
    expect(spent.approvalFor(CALL)?.approval.spent).toBe(true);

    await tasks.save(spent.returnApproval(at));

    expect((await readBack(approved)).approvalFor(CALL)?.approval.grants).toBe(
      true,
    );
  });

  it('lets only one of two calls racing for a grant claim it', async () => {
    const { task, owner, runId } = await asking();
    const at = task.approvalFor(CALL)?.at ?? NotePosition.of(0);

    await tasks.save(
      task.answerAs(
        { person: owner, team: MEMBER, actors: everybodyActs },
        at,
        {
          line: null,
          body: TaskNoteBody.of('Approved.'),
          at: NOW,
          voice: Voice.person(owner),
        },
        'approved',
      ),
    );

    const claiming = async () =>
      withCurrentRun(await readBack(task), runId).clearFor(
        CALL,
        NEEDED,
        {
          line: null,
          body: TaskNoteBody.of('Approve linear.comment?'),
          at: NOW,
          voice: Voice.station(runId),
        },
        runId,
        null,
      );

    const [one, other] = await Promise.all([claiming(), claiming()]);

    expect(one.check.kind).toBe('approved');
    expect(other.check.kind).toBe('approved');

    await tasks.save(one.task);
    await expect(tasks.save(other.task)).rejects.toBeInstanceOf(
      TaskVersionConflictError,
    );
    expect((await readBack(task)).approvalFor(CALL)?.approval.spent).toBe(true);
  });

  it('is read back approved with the person’s changes, typed as requested', async () => {
    const { task, owner } = await asking(
      ApprovalSubject.toolCall(
        ToolCall.of(
          Tool.of('queue.drain'),
          ToolInputs.of({ queue: 'retries', limit: 500 }),
        ),
      ),
    );
    const at =
      task.notes[task.notes.length - 1]?.position ?? NotePosition.of(0);

    await tasks.save(
      task.answerAs(
        { person: owner, team: MEMBER, actors: everybodyActs },
        at,
        {
          line: null,
          body: TaskNoteBody.of('Approved.'),
          at: NOW,
          voice: Voice.person(owner),
        },
        'approved',
        { queue: 'retries', limit: '100' },
      ),
    );

    const edited = (await readBack(task)).notes[at.value]?.approval?.edited;
    expect(edited?.tool.value).toBe('queue.drain');
    expect(edited?.inputs.values).toEqual({ queue: 'retries', limit: 100 });
  });

  it('is read back with structured inputs, and a person’s change to one of them', async () => {
    const asked = ApprovalSubject.toolCall(
      ToolCall.of(
        Tool.of('linear.issue-create'),
        ToolInputs.of({
          input: { title: 'Broken', labelIds: ['bug'], estimate: null },
        }),
      ),
    );
    const { task, owner } = await asking(asked);
    const at =
      task.notes[task.notes.length - 1]?.position ?? NotePosition.of(0);

    expect((await readBack(task)).approvalFor(asked)?.approval.open).toBe(true);

    await tasks.save(
      task.answerAs(
        { person: owner, team: MEMBER, actors: everybodyActs },
        at,
        {
          line: null,
          body: TaskNoteBody.of('Approved, retitled.'),
          at: NOW,
          voice: Voice.person(owner),
        },
        'approved',
        { input: '{"title": "Broken queue", "labelIds": ["bug"]}' },
      ),
    );

    const edited = (await readBack(task)).notes[at.value]?.approval?.edited;
    expect(edited?.inputs.values).toEqual({
      input: { title: 'Broken queue', labelIds: ['bug'] },
    });
  });

  it('is read back with what the agent said it wants to do', async () => {
    const { list } = await createTeam(db, tasks, `approvals-${randomUUID()}`);
    const runId = RunId.of(randomUUID());
    await aRunOf(db, {
      id: runId.value,
      workspaceId: list.workspaceId.value,
      taskId: list.id.value,
    });

    await tasks.save(
      list.closeConversation({
        line: null,
        body: TaskNoteBody.of('Set up.'),
        at: NOW,
        voice: Voice.station(),
      }),
    );
    const closed = await readBack(list);

    await tasks.save(
      withCurrentRun(closed, runId).clearFor(
        CALL,
        NEEDED,
        {
          line: null,
          body: TaskNoteBody.of('Approve linear.comment?'),
          at: NOW,
          voice: Voice.station(runId),
        },
        runId,
        ApprovalIntent.from('post the fix on ENG-12'),
      ).task,
    );

    expect(
      (await readBack(closed)).approvalFor(CALL)?.approval.intent?.value,
    ).toBe('post the fix on ENG-12');
  });

  it('keeps an intent that ends in a space and a full stop, and saves the task again', async () => {
    const { list } = await createTeam(db, tasks, `approvals-${randomUUID()}`);
    const runId = RunId.of(randomUUID());
    await aRunOf(db, {
      id: runId.value,
      workspaceId: list.workspaceId.value,
      taskId: list.id.value,
    });
    await tasks.save(
      list.closeConversation({
        line: null,
        body: TaskNoteBody.of('Set up.'),
        at: NOW,
        voice: Voice.station(),
      }),
    );
    const closed = await readBack(list);
    await tasks.save(
      withCurrentRun(closed, runId).clearFor(
        CALL,
        NEEDED,
        {
          line: null,
          body: TaskNoteBody.of('Approve linear.comment?'),
          at: NOW,
          voice: Voice.station(runId),
        },
        runId,
        ApprovalIntent.from('Deploy it .'),
      ).task,
    );

    expect(
      (await readBack(closed)).approvalFor(CALL)?.approval.intent?.value,
    ).toBe('Deploy it');

    // A stored intent that ends in a space.
    await db
      .update(schema.taskNote)
      .set({
        approval: sql`jsonb_set(${schema.taskNote.approval}, '{intent}', '"Deploy it "')`,
      })
      .where(
        and(
          eq(schema.taskNote.taskId, list.id.value),
          isNotNull(schema.taskNote.approval),
        ),
      );
    const again = await tasks.find(closed.id);

    expect(again?.approvalFor(CALL)?.approval.intent?.value).toBe('Deploy it');

    if (!again) {
      throw new Error('the task could not be read back');
    }
    await tasks.save(again);
    await tasks.save(await readBack(closed));

    const [note] = await db
      .select({ approval: schema.taskNote.approval })
      .from(schema.taskNote)
      .where(
        and(
          eq(schema.taskNote.taskId, list.id.value),
          isNotNull(schema.taskNote.approval),
        ),
      );
    expect(note.approval?.intent).toBe('Deploy it');
  });

  it('is read back dismissed, and stays dismissed', async () => {
    const { task, owner } = await asking();
    const at = task.approvalFor(CALL)?.at ?? NotePosition.of(0);

    await tasks.save(
      task.answerAs(
        { person: owner, team: MEMBER, actors: everybodyActs },
        at,
        {
          line: null,
          body: TaskNoteBody.of('Not before the release.'),
          at: NOW,
          voice: Voice.person(owner),
        },
        'dismissed',
      ),
    );

    const dismissed = await readBack(task);
    expect(dismissed.approvalFor(CALL)?.approval.dismisses).toBe(true);
    expect(dismissed.approvalFor(CALL)?.approval.grants).toBe(false);
  });
});

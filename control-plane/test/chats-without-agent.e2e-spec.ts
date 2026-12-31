import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { ARTIFACT_FILES } from '@work/application/ports/artifact-files.port';
import {
  LINE_MAPS,
  type LineMapsPort,
} from '@work/application/ports/line-maps.port';
import { WorkRequesters } from '@work/application/services/work-requesters';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { AgentQuestion } from '@work/domain/value-objects/agent-question';
import { Branch } from '@work/domain/value-objects/branch.vo';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { HoldId } from '@work/domain/value-objects/hold-id.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { TeamMembers } from '@work/domain/value-objects/team-members.vo';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import type { ProposalRow } from '@work/infrastructure/persistence/drizzle/schemas/chat.schema';
import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { agentStationOn } from './support/agent-station';
import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { insertRuns } from './support/ended-runs';
import { eventually } from './support/eventually';
import { aDispatch, RAN_IN, requestedByChat } from './support/runs';
import * as schema from './support/schema';
import { insertedTaskWithoutEvents } from './support/tasks';
import { type CreatedTeam, createTeam } from './support/team';

const ADMIN_TOKEN = `admin.${randomUUID()}`;
const NOW = new Date('2026-12-30T09:00:00.000Z');
const SECRET = 'Acquire Globex';

interface Answer {
  readonly chats: number;
  readonly deleted: number;
  readonly next: string | null;
}

describe('deleting the chats without an agent (e2e)', () => {
  let app: INestApplication;
  let db: DrizzleDatabase;
  let team: CreatedTeam;
  let tasks: DrizzleTaskRepository;
  const discarded = new Set<string>();

  const asked = (body: object, token = ADMIN_TOKEN) =>
    served(app)
      .post('/api/admin/chats-without-agent/deletion')
      .set('Authorization', `Bearer ${token}`)
      .send(body);
  const answered = async (body: object) =>
    bodyOf<Answer>(await asked(body).expect(200));

  const chatIn = async (
    scope: 'private' | 'main',
    agentId: string | null,
    proposals: readonly ProposalRow['state'][] = [],
  ): Promise<string> => {
    const id = randomUUID();

    await db.insert(schema.chat).values({
      id,
      workspaceId: team.workspaceId.value,
      teamId: team.teamId.value,
      startedById: scope === 'main' ? null : team.owner.value,
      scope,
      agentId,
      title: SECRET,
      harness: 'claude-code',
    });
    await db.insert(schema.chatMessage).values([
      {
        chatId: id,
        position: 0,
        kind: 'message',
        body: SECRET,
        at: NOW,
        authorId: team.owner.value,
        acknowledgedAt: NOW,
      },
      ...proposals.map((state, at) => ({
        chatId: id,
        position: at + 1,
        kind: 'proposed' as const,
        body: SECRET,
        at: NOW,
        runId: randomUUID(),
        proposal: {
          lineId: team.line.id.value,
          stationId: team.stationId.value,
          title: SECRET,
          description: null,
          base: null,
          state,
          taskId: state === 'created' ? randomUUID() : null,
          decidedAt: state === 'open' ? null : NOW.toISOString(),
        },
      })),
    ]);

    return id;
  };

  const working = async (chatId: string, state: 'queued' | 'claimed') => {
    const runId = randomUUID();
    const place = {
      workspaceId: team.workspaceId.value,
      teamId: team.teamId.value,
    };

    await insertRuns(db, {
      id: runId,
      workspaceId: place.workspaceId,
      harness: 'claude-code',
      ...requestedByChat(chatId, place),
      state,
      ...(state === 'claimed' && {
        claimedBy: randomUUID(),
        leaseExpiresAt: new Date(Date.now() + 3_600_000),
        startedAt: NOW,
        firstStartedAt: NOW,
        ranIn: RAN_IN,
      }),
      spec: {
        checkouts: [],
        command: { executable: 'claude-agent-acp', args: [] },
        briefing: SECRET,
        handover: { options: [], noteLimit: 0 },
        resume: {},
      },
    });
    await db
      .insert(schema.dispatch)
      .values(aDispatch({ runId, chatId, ...place }));
    await db
      .update(schema.chat)
      .set({ currentRunId: runId, currentRunPurpose: 'answering' })
      .where(eq(schema.chat.id, chatId));

    return runId;
  };

  const artifactOf = async (chatId: string, readerId: string | null) => {
    const id = randomUUID();
    const fileId = randomUUID();

    await db.insert(schema.artifact).values({
      id,
      workspaceId: team.workspaceId.value,
      teamId: team.teamId.value,
      chatId,
      title: `${SECRET} ${id}`,
      readerId,
    });
    await db.insert(schema.artifactVersion).values({
      artifactId: id,
      number: 1,
      fileId,
      name: 'report.html',
      contentType: 'text/html',
      size: 10,
      runId: randomUUID(),
      publishedAt: NOW,
    });

    return { id, fileId };
  };

  const heldFor = async (chatId: string): Promise<string> => {
    const id = randomUUID();
    const at = StationId.of(await agentStationOn(db, team));
    const line = present(
      await app.get<LineMapsPort>(LINE_MAPS).findByStation(at),
    );

    await tasks.add(
      Task.openedInChat({
        line,
        at,
        title: TaskTitle.of('Retry the hook'),
        description: null,
        branch: Branch.of(`fix/${id}`),
        defaultBranch: Branch.of('main'),
        rank: TaskRank.of('i'),
        by: team.owner,
        members: TeamMembers.of([team.owner]),
        chat: ChatId.of(chatId),
        hold: HoldId.of(randomUUID()),
        now: NOW,
        ledFromOutside: false,
        newId: () => id,
      }),
    );

    return id;
  };

  const kept = async (ids: readonly string[]) =>
    (
      await db
        .select({ id: schema.chat.id })
        .from(schema.chat)
        .where(inArray(schema.chat.id, [...ids]))
    ).map((each) => each.id);

  beforeAll(async () => {
    app = await openApp(
      (module) =>
        module.overrideProvider(ARTIFACT_FILES).useValue(
          partial({
            discard: async (
              _workspaceId: unknown,
              ids: readonly { readonly value: string }[],
            ) => {
              ids.forEach((each) => discarded.add(each.value));
            },
          }),
        ),
      { env: { SPOTLIGHT_ADMIN_TOKEN: ADMIN_TOKEN } },
    );
    db = app.get<DrizzleDatabase>(DRIZZLE);
    tasks = app.get(DrizzleTaskRepository);
    team = await createTeam(db, tasks, `no-agent-${randomUUID().slice(0, 8)}`);
  }, 60_000);

  afterAll(async () => {
    await app.close();
  });

  it('counts first, then deletes the chats with what is only theirs, and keeps the rest', async () => {
    const agentId = randomUUID();
    const others = [
      await chatIn('private', agentId, ['open']),
      await chatIn('main', agentId, ['open']),
    ];
    const queued = await chatIn('private', null, [
      'open',
      'created',
      'dismissed',
    ]);
    const claimed = await chatIn('private', null, ['open']);
    const quiet = await chatIn('private', null);
    const old = [queued, claimed, quiet];
    const runs = [
      await working(queued, 'queued'),
      await working(claimed, 'claimed'),
    ];
    const own = await artifactOf(queued, team.owner.value);
    const shared = await artifactOf(queued, null);
    const ofAgent = await artifactOf(present(others[0]), team.owner.value);
    const proposed = await insertedTaskWithoutEvents(db, team);
    await db
      .update(schema.task)
      .set({ proposedInChatId: queued, proposedInPosition: 2 })
      .where(eq(schema.task.id, proposed));
    const held = await heldFor(quiet);
    const file = randomUUID();
    await db.insert(schema.attachmentClaim).values({
      id: file,
      workspaceId: team.workspaceId.value,
      chatId: quiet,
    });
    await db.insert(schema.chatAttachment).values({
      id: file,
      chatId: quiet,
      messagePosition: 0,
      place: 0,
      name: 'plan.txt',
      contentType: 'text/plain',
      size: 3,
    });
    await db.insert(schema.chatMark).values({
      workspaceId: team.workspaceId.value,
      chatId: quiet,
      kind: 'slack.thread',
      value: randomUUID(),
      finds: true,
    });
    const notice = randomUUID();
    await db.insert(schema.notice).values({
      id: notice,
      workspaceId: team.workspaceId.value,
      teamId: team.teamId.value,
      addresseeId: team.owner.value,
      form: 'asked',
      subject: AgentQuestion.in(ChatId.of(queued)),
      link: `agent/${queued}`,
      linkLabel: 'Open chat',
      headline: 'A question',
      points: ['Which queue?'],
      createdAt: NOW,
    });

    const counts = {
      chats: 3,
      running: 2,
      openProposals: 2,
      privateArtifacts: 1,
      keptTasks: 2,
      heldTasks: 1,
      next: null,
    };
    const preview = await asked({}).expect(200);
    expect(preview.body).toEqual({ ...counts, deleted: 0, failed: 0 });
    expect(JSON.stringify(preview.body)).not.toContain(SECRET);
    expect((await kept(old)).sort()).toEqual([...old].sort());

    expect(await answered({ delete: true })).toEqual({
      ...counts,
      deleted: 3,
      failed: 0,
    });
    expect(await kept(old)).toEqual([]);
    expect((await kept(others)).sort()).toEqual([...others].sort());

    // What reacts to the deletion comes a moment later.
    await eventually(async () => {
      const found = await db
        .select()
        .from(schema.run)
        .where(inArray(schema.run.id, runs));
      const [first, second] = runs.map((id) =>
        found.find((each) => each.id === id),
      );

      return first?.state === 'cancelled' && second?.stopRequestedAt;
    });
    await eventually(async () => discarded.has(own.fileId));
    await eventually(
      async () =>
        (
          await db
            .select({ at: schema.notice.resolvedAt })
            .from(schema.notice)
            .where(eq(schema.notice.id, notice))
        )[0]?.at,
    );
    expect(
      (
        await db
          .select({ id: schema.artifact.id })
          .from(schema.artifact)
          .where(eq(schema.artifact.teamId, team.teamId.value))
      )
        .map((each) => each.id)
        .sort(),
    ).toEqual([shared.id, ofAgent.id].sort());
    expect(discarded).toEqual(new Set([own.fileId]));
    expect(
      await db
        .select()
        .from(schema.attachmentClaim)
        .where(eq(schema.attachmentClaim.id, file)),
    ).toEqual([]);
    expect(
      await db
        .select()
        .from(schema.goneArchiveHolder)
        .where(
          eq(
            schema.goneArchiveHolder.workingCopyKey,
            WorkRequesters.chatWorkingCopyKey(ChatId.of(queued)),
          ),
        ),
    ).toHaveLength(1);

    // Both tasks stay. The held one waits for its person, who sends it to the line as before.
    const taskPath = (id: string) =>
      `/api/teams/${team.teamId.value}/tasks/${id}`;
    await served(app)
      .get(taskPath(proposed))
      .set(TEST_USER_HEADER, team.owner.value)
      .expect(200);
    expect(present(await tasks.find(TaskId.of(held))).onHold).toBe(true);
    await served(app)
      .post(`${taskPath(held)}/resume`)
      .set(TEST_USER_HEADER, team.owner.value)
      .send({ next: 'continue' })
      .expect((answer) => {
        expect(answer.status).toBeLessThan(300);
      });
    expect(present(await tasks.find(TaskId.of(held))).onHold).toBe(false);

    expect(await answered({ delete: true })).toMatchObject({
      chats: 0,
      deleted: 0,
      failed: 0,
      next: null,
    });
  });

  it('goes on after the last chat of the page before', async () => {
    const old = [
      await chatIn('private', null),
      await chatIn('private', null),
      await chatIn('private', null),
    ].sort();

    const first = await answered({ limit: 2, delete: true });
    expect(first).toMatchObject({ chats: 2, deleted: 2, next: old[1] });
    expect(await kept(old)).toEqual([old[2]]);

    const second = await answered({
      limit: 2,
      after: first.next,
      delete: true,
    });
    expect(second).toMatchObject({ chats: 1, deleted: 1, next: null });
    expect(await kept(old)).toEqual([]);
  });

  it('refuses anybody without the admin token, and a body that is not clear', async () => {
    const old = await chatIn('private', null);

    await asked({ delete: true }, 'someone').expect(401);
    for (const body of [{ delete: 'true' }, { limit: 0 }, { after: 3 }]) {
      await asked(body).expect(400);
    }

    expect(await kept([old])).toEqual([old]);
  });
});

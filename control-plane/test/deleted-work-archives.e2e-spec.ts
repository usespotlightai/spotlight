import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { INestApplication } from '@nestjs/common';
import { EventDelivery } from '@platform/events/event-delivery';
import { EventOutbox } from '@platform/events/event-outbox';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { RemoveReleasedArchives } from '@runs/application/services/remove-released-archives.service';
import { WorkingCopyArchive } from '@runs/domain/aggregates/working-copy-archive.aggregate';
import { ArchiveGrantee } from '@runs/domain/value-objects/archive-grantee.vo';
import { StoreSnapshot } from '@runs/domain/value-objects/archive-location.vo';
import { WorkingCopyArchiveId } from '@runs/domain/value-objects/working-copy-archive-id.vo';
import { WorkingCopyKey } from '@runs/domain/value-objects/working-copy-key.vo';
import { DrizzleWorkingCopyArchiveRepository } from '@runs/infrastructure/persistence/drizzle/repositories/working-copy-archive.repository';
import {
  TEAM_DELETED,
  type TeamDeletedIntegrationEvent,
} from '@shared-kernel/application/integration-events/team-deleted.integration-event';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import {
  SnapshotName,
  WorkingCopyStoreName,
} from '@shared-kernel/domain/value-objects/working-copy-names.vo';
import { WorkRequesters } from '@work/application/services/work-requesters';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { eventually } from './support/eventually';
import { aRunOf } from './support/run-ended';
import * as schema from './support/schema';
import { addedTask, type CreatedTeam, createTeam } from './support/team';

const [, BACKFILL] = readFileSync(
  join(__dirname, '..', 'drizzle', '20261220023617_gone_archive_holders.sql'),
  'utf8',
).split('--> statement-breakpoint');

let app: INestApplication;
let db: DrizzleDatabase;
let archives: DrizzleWorkingCopyArchiveRepository;
let team: CreatedTeam;

beforeAll(async () => {
  app = await openApp();
  db = app.get<DrizzleDatabase>(DRIZZLE);
  archives = app.get(DrizzleWorkingCopyArchiveRepository);
  team = await createTeam(
    db,
    app.get(DrizzleTaskRepository),
    `gone-${randomUUID().slice(0, 8)}`,
  );
}, 60_000);

afterAll(async () => {
  await app.close();
});

// A snapshot, so its removal is queued for a host of the store and nothing reaches Spotlight's storage.
const archivedFor = async (key: string): Promise<WorkingCopyArchive> => {
  const at = new Date(Date.now() - 60_000);
  const grantee = await aRunOf(db, {
    id: randomUUID(),
    workspaceId: team.workspaceId.value,
  });
  const granted = WorkingCopyArchive.grant({
    id: WorkingCopyArchiveId.of(randomUUID()),
    workspaceId: team.workspaceId,
    workingCopyKey: WorkingCopyKey.parse(key),
    held: true,
    grantee: ArchiveGrantee.run(RunId.of(grantee)),
    location: StoreSnapshot.of(
      WorkingCopyStoreName.of('s3://team-a'),
      SnapshotName.of('base-v1'),
    ),
    at,
  });

  await archives.add(granted);
  await archives.save(granted.complete(null, at));

  return granted;
};

const goneRecorded = async (key: string): Promise<boolean> =>
  (
    await db
      .select()
      .from(schema.goneArchiveHolder)
      .where(
        and(
          eq(schema.goneArchiveHolder.workspaceId, team.workspaceId.value),
          eq(schema.goneArchiveHolder.workingCopyKey, key),
        ),
      )
  ).length === 1;

const removedByTheJob = async (archive: WorkingCopyArchive) => {
  await app.get(RemoveReleasedArchives).processDue();

  return (await archives.find(archive.id)) === null;
};

describe('the archives of deleted work (e2e)', () => {
  it('records a task deleted through the API as gone, and the job removes its archive at once', async () => {
    const task = await addedTask(app.get(DrizzleTaskRepository), team);
    const key = WorkRequesters.taskWorkingCopyKey(task.id);
    const archive = await archivedFor(key);

    expect(await removedByTheJob(archive)).toBe(false);

    await served(app)
      .delete(`/api/teams/${team.teamId.value}/tasks/${task.id.value}`)
      .set(TEST_USER_HEADER, team.owner.value)
      .expect(204);

    expect(await goneRecorded(key)).toBe(true);
    expect(await removedByTheJob(archive)).toBe(true);
  });

  it('records the chats of a deleted team as gone, and the job removes their archives', async () => {
    const chatId = randomUUID();
    await db.insert(schema.chat).values({
      id: chatId,
      workspaceId: team.workspaceId.value,
      teamId: team.teamId.value,
      startedById: team.owner.value,
      title: 'Planning',
      harness: 'dev',
      sessionId: 'session_1',
    });
    const key = WorkRequesters.chatWorkingCopyKey(ChatId.of(chatId));
    const archive = await archivedFor(key);

    expect(await removedByTheJob(archive)).toBe(false);

    const deleted: TeamDeletedIntegrationEvent = {
      kind: TEAM_DELETED,
      workspaceId: team.workspaceId.value,
      teamId: team.teamId.value,
      key: team.slug,
    };
    await app.get(EventOutbox).record([deleted]);

    await eventually(async () => {
      await app.get(EventDelivery).drain(2_000);

      return goneRecorded(key);
    });
    expect(await removedByTheJob(archive)).toBe(true);
  });
});

describe('recording the work deleted before the migration', () => {
  it('records the working copies of deleted tasks and chats, and not those of live work or of another owner', async () => {
    const workspaceId = `ws_backfill_${randomUUID().slice(0, 8)}`;
    const liveTask = randomUUID();
    const liveChat = randomUUID();

    await db.insert(schema.task).values({
      id: liveTask,
      branch: `feat/${liveTask}`,
      openedFrom: 'person',
      workspaceId,
      stationId: team.stationId.value,
      title: 'Still here',
    });
    await db.insert(schema.chat).values({
      id: liveChat,
      workspaceId,
      teamId: team.teamId.value,
      startedById: team.owner.value,
      title: 'Still here',
      harness: 'dev',
    });

    const keys = {
      deletedTask: `work/task-${randomUUID()}`,
      deletedChat: `work/chat-${randomUUID()}`,
      liveTask: `work/task-${liveTask}`,
      liveChat: `work/chat-${liveChat}`,
      otherOwner: `replays/task-${randomUUID()}`,
    };
    const now = new Date();

    for (const key of [...Object.values(keys), keys.deletedTask]) {
      await db.insert(schema.workingCopyArchive).values({
        id: randomUUID(),
        workspaceId,
        workingCopyKey: key,
        grantedToRunId: randomUUID(),
        size: 1,
        sha256: 'c'.repeat(64),
        grantedAt: now,
        completedAt: now,
      });
    }

    await db.execute(sql.raw(BACKFILL));
    await db.execute(sql.raw(BACKFILL));

    const recorded = await db
      .select({ key: schema.goneArchiveHolder.workingCopyKey })
      .from(schema.goneArchiveHolder)
      .where(eq(schema.goneArchiveHolder.workspaceId, workspaceId));

    expect(recorded.map((each) => each.key).sort()).toEqual(
      [keys.deletedChat, keys.deletedTask].sort(),
    );
  });
});

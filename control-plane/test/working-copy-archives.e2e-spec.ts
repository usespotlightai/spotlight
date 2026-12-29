import { randomUUID } from 'node:crypto';

import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import type { ArchiveCursor } from '@runs/application/ports/archive-references.port';
import type { SnapshotRemovalsPort } from '@runs/application/ports/snapshot-removals.port';
import type { WorkingCopyArchiveStorePort } from '@runs/application/ports/working-copy-archive-store.port';
import { ArchiveHolders } from '@runs/application/services/archive-holders.service';
import { RemoveReleasedArchives } from '@runs/application/services/remove-released-archives.service';
import {
  type ArchiveFacts,
  type StoredArchive,
  WorkingCopyArchive,
} from '@runs/domain/aggregates/working-copy-archive.aggregate';
import { WorkingCopyArchiveVersionConflictError } from '@runs/domain/exceptions/working-copy-archive-version-conflict.error';
import { ArchiveDigest } from '@runs/domain/value-objects/archive-digest.vo';
import { ArchiveGrantee } from '@runs/domain/value-objects/archive-grantee.vo';
import {
  SpotlightStorage,
  StoreSnapshot,
} from '@runs/domain/value-objects/archive-location.vo';
import { ArchiveSize } from '@runs/domain/value-objects/archive-size.vo';
import { WorkingCopyArchiveId } from '@runs/domain/value-objects/working-copy-archive-id.vo';
import { WorkingCopyKey } from '@runs/domain/value-objects/working-copy-key.vo';
import { DrizzleArchiveReferenceLocks } from '@runs/infrastructure/persistence/drizzle/archive-reference-locks';
import { DrizzleGoneArchiveHolders } from '@runs/infrastructure/persistence/drizzle/ledgers/gone-archive-holders.ledger';
import { DrizzleSnapshotRemovals } from '@runs/infrastructure/persistence/drizzle/ledgers/snapshot-removals.ledger';
import { DrizzleArchiveReferences } from '@runs/infrastructure/persistence/drizzle/readers/archive-references.reader';
import { DrizzleWorkingCopyArchiveRepository } from '@runs/infrastructure/persistence/drizzle/repositories/working-copy-archive.repository';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import {
  SnapshotName,
  WorkingCopyStoreName,
} from '@shared-kernel/domain/value-objects/working-copy-names.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { DrizzleWorkArchiveHolders } from '@work/infrastructure/persistence/drizzle/readers/work-archive-holders.reader';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';
import { insertRuns } from './support/ended-runs';
import { overriding } from './support/overriding';
import { aRunOf } from './support/run-ended';
import { requestedByTask } from './support/runs';
import * as schema from './support/schema';
import { insertStations } from './support/stations';

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const NOW = new Date('2026-09-25T12:00:00.000Z');
const ago = (ms: number): Date => new Date(NOW.getTime() - ms);

const SHA256 = 'c'.repeat(64);
const STORED: StoredArchive = {
  size: ArchiveSize.of(4_096),
  digest: ArchiveDigest.of(SHA256),
};

let database: TestDatabase;
let db: DrizzleDatabase;
let archives: DrizzleWorkingCopyArchiveRepository;
let references: DrizzleArchiveReferences;
let holders: ArchiveHolders;
let goneHolders: DrizzleGoneArchiveHolders;
let stationId: string;
let otherStationId: string;

beforeAll(async () => {
  database = await openDatabase('working_copy_archives');
  db = database.db;
  archives = new DrizzleWorkingCopyArchiveRepository(new DrizzleContext(db), {
    dispatch: async () => {},
  });
  references = new DrizzleArchiveReferences(new DrizzleContext(db));
  holders = new ArchiveHolders();
  holders.register(new DrizzleWorkArchiveHolders(new DrizzleContext(db)));
  goneHolders = new DrizzleGoneArchiveHolders(new DrizzleContext(db));

  const lineId = randomUUID();
  stationId = randomUUID();
  otherStationId = randomUUID();

  await db.insert(schema.line).values({
    id: lineId,
    key: 'delivery',
    workspaceId: 'ws_1',
    teamId: 'team_1',
    name: 'Delivery',
  });
  await insertStations(db, [
    {
      id: stationId,
      key: 'build',
      workspaceId: 'ws_1',
      lineId,
      name: 'Build',
      position: 0,
    },
    {
      id: otherStationId,
      key: 'ship',
      workspaceId: 'ws_1',
      lineId,
      name: 'Ship',
      position: 1,
    },
  ]);
}, 60_000);

afterAll(async () => {
  await database.close();
});

const aTask = async (
  state: {
    stationId?: string;
    sessionId?: string | null;
    finishedAt?: Date | null;
    updatedAt?: Date;
  } = {},
): Promise<string> => {
  const id = randomUUID();

  await db.insert(schema.task).values({
    id,
    branch: `feat/test-${id}`,
    openedFrom: 'person',
    workspaceId: 'ws_1',
    stationId: state.stationId ?? stationId,
    title: 'Archive the working copy',
    sessionId: state.sessionId === undefined ? 'session_1' : state.sessionId,
    finishedAt: state.finishedAt ?? null,
    workingCopyReleasedAt: state.finishedAt ?? null,
    updatedAt: state.updatedAt ?? ago(DAY),
  });

  return id;
};

const aChat = async (
  sessionId: string | null = 'session_1',
  updatedAt: Date = NOW,
) => {
  const id = randomUUID();

  await db.insert(schema.chat).values({
    id,
    workspaceId: 'ws_1',
    teamId: 'team_1',
    startedById: 'user_1',
    title: 'Planning',
    harness: 'dev',
    sessionId,
    workingCopyReleasedAt: nonEmpty(sessionId) ? null : updatedAt,
    createdAt: updatedAt,
    updatedAt,
  });

  return id;
};

const forTask = (taskId: string): WorkingCopyKey =>
  WorkingCopyKey.of('work', `task-${taskId}`);

const forChat = (chatId: string): WorkingCopyKey =>
  WorkingCopyKey.of('work', `chat-${chatId}`);

// What the work context records in the transaction that deletes a task or chat.
const deletedHolder = async (
  key: (id: string) => WorkingCopyKey,
): Promise<string> => {
  const id = randomUUID();

  await goneHolders.gone('ws_1', key(id).value);

  return id;
};

const archived = async (
  key: WorkingCopyKey,
  times: { grantedAt: Date; completedAt?: Date; store?: string },
  workspaceId = 'ws_1',
): Promise<WorkingCopyArchive> => {
  const grantee = await aRunOf(db, { id: randomUUID(), workspaceId });
  const granted = WorkingCopyArchive.grant({
    id: WorkingCopyArchiveId.of(randomUUID()),
    workspaceId: WorkspaceId.of(workspaceId),
    workingCopyKey: key,
    held: true,
    grantee: ArchiveGrantee.run(RunId.of(grantee)),
    location: nonEmpty(times.store)
      ? StoreSnapshot.of(
          WorkingCopyStoreName.of(times.store),
          SnapshotName.of('base-v1'),
        )
      : SpotlightStorage.of(STORED.size, STORED.digest),
    at: times.grantedAt,
  });

  await archives.add(granted);

  if (!times.completedAt) {
    return granted;
  }

  await archives.save(granted.complete(STORED, times.completedAt));

  return present(await archives.find(granted.id));
};

const factsNow = async () => {
  const page = await references.due(
    WorkingCopyArchive.removalCutoffs(NOW),
    null,
    500,
  );
  const held = await holders.stateOf(
    page.due.map((each) => each.workingCopyKey),
  );

  return new Map(
    page.due.map((each) => [
      each.id.value,
      {
        holder: held.get(each.workingCopyKey.value) ?? null,
        supersededAt: each.supersededAt,
        olderStored: each.olderStored,
        lastStartedFromAt: each.lastStartedFromAt,
        pinned: each.pinned,
      },
    ]),
  );
};

const dueNow = async () => {
  const facts = await factsNow();
  const due = new Map<string, ArchiveFacts>();

  for (const [id, each] of facts) {
    const archive = await archives.find(WorkingCopyArchiveId.of(id));

    if (archive?.removableAt(NOW, each)) {
      due.set(id, each);
    }
  }

  return due;
};

describe('storing working copy archives', () => {
  it('finds the newest completed archive of a piece of work, and nothing incomplete', async () => {
    const taskId = await aTask();
    const older = await archived(forTask(taskId), {
      grantedAt: ago(3 * HOUR),
      completedAt: ago(3 * HOUR),
    });
    const newer = await archived(forTask(taskId), {
      grantedAt: ago(2 * HOUR),
      completedAt: ago(2 * HOUR),
    });
    await archived(forTask(taskId), { grantedAt: ago(HOUR) });

    const found = await archives.newestCompleted(
      WorkspaceId.of('ws_1'),
      forTask(taskId),
    );

    expect(found?.id.value).toBe(newer.id.value);
    expect(found?.completedAt).toEqual(ago(2 * HOUR));
    expect(found?.id.value).not.toBe(older.id.value);
  });

  it('writes an archive over only the version it read, and deletes one removed', async () => {
    const taskId = await aTask();
    const granted = await archived(forTask(taskId), { grantedAt: ago(HOUR) });

    await archives.save(granted.complete(STORED, ago(HOUR)));

    await expect(archives.save(granted.complete(STORED, NOW))).rejects.toThrow(
      WorkingCopyArchiveVersionConflictError,
    );

    const completed = present(await archives.find(granted.id));
    await archives.save(
      completed.remove(NOW, {
        holder: null,
        supersededAt: null,
        olderStored: false,
        lastStartedFromAt: null,
        pinned: false,
      }),
    );

    await expect(archives.find(granted.id)).resolves.toBeNull();
  });

  it('releases archives no later run will restore, and keeps the rest', async () => {
    const carryingOn = await aTask();
    const finishedLongAgo = await aTask({
      finishedAt: ago(9 * DAY),
      updatedAt: ago(9 * DAY),
    });
    const finishedLately = await aTask({
      finishedAt: ago(2 * DAY),
      updatedAt: ago(2 * DAY),
    });
    const movedOn = await aTask({
      stationId: otherStationId,
      sessionId: null,
      updatedAt: ago(8 * DAY),
    });
    const leftItsConversation = await aChat(null, ago(8 * DAY));
    const deleted = await deletedHolder(forTask);
    const deletedChat = await deletedHolder(forChat);

    const stillArchived = await archived(forTask(carryingOn), {
      grantedAt: ago(30 * DAY),
      completedAt: ago(30 * DAY),
    });
    const releasedLongAgo = await archived(forTask(finishedLongAgo), {
      grantedAt: ago(10 * DAY),
      completedAt: ago(10 * DAY),
    });
    const releasedLately = await archived(forTask(finishedLately), {
      grantedAt: ago(10 * DAY),
      completedAt: ago(10 * DAY),
    });
    const archivedAtAnotherStation = await archived(forTask(movedOn), {
      grantedAt: ago(10 * DAY),
      completedAt: ago(10 * DAY),
    });
    const releasedOfAChat = await archived(forChat(leftItsConversation), {
      grantedAt: ago(10 * DAY),
      completedAt: ago(10 * DAY),
    });
    const ofADeletedTask = await archived(forTask(deleted), {
      grantedAt: ago(HOUR),
      completedAt: ago(HOUR),
    });
    const ofADeletedChat = await archived(forChat(deletedChat), {
      grantedAt: ago(HOUR),
      completedAt: ago(HOUR),
    });
    const ofAChat = await archived(forChat(await aChat()), {
      grantedAt: ago(30 * DAY),
      completedAt: ago(30 * DAY),
    });
    const neverCompleted = await archived(forTask(carryingOn), {
      grantedAt: ago(2 * DAY),
    });
    const stillUploading = await archived(forTask(carryingOn), {
      grantedAt: ago(HOUR),
    });

    const due = await dueNow();

    expect(due.get(releasedLongAgo.id.value)?.holder).toEqual({
      released: true,
      changedAt: ago(9 * DAY),
    });
    expect(due.get(releasedOfAChat.id.value)?.holder).toEqual({
      released: true,
      changedAt: ago(8 * DAY),
    });
    expect(due.get(ofADeletedTask.id.value)?.holder).toBeNull();
    expect(due.get(ofADeletedChat.id.value)?.holder).toBeNull();
    expect(due.has(neverCompleted.id.value)).toBe(true);

    expect(due.has(stillArchived.id.value)).toBe(false);
    expect(due.has(archivedAtAnotherStation.id.value)).toBe(false);
    expect(due.has(releasedLately.id.value)).toBe(false);
    expect(due.has(ofAChat.id.value)).toBe(false);
    expect(due.has(stillUploading.id.value)).toBe(false);

    for (const id of [
      releasedLongAgo,
      releasedOfAChat,
      ofADeletedTask,
      ofADeletedChat,
      neverCompleted,
    ]) {
      const archive = present(await archives.find(id.id));
      const facts = due.get(id.id.value);

      expect(facts && archive.removableAt(NOW, facts)).toBe(true);
    }
  });

  it('retains an archive a task run started from for thirty days after the latest such start', async () => {
    const startedFrom = async (archive: WorkingCopyArchive, at: Date) => {
      await insertRuns(db, {
        id: randomUUID(),
        workspaceId: 'ws_1',
        harness: 'dev',
        state: 'completed',
        endedAt: new Date(),
        ...requestedByTask(randomUUID()),
        spec: {},
        startedFromArchiveId: archive.id.value,
        startedFromCheckouts: [],
        startedFromAttempt: 1,
        startedFromAt: at,
      });
    };
    const finished = { finishedAt: ago(40 * DAY), updatedAt: ago(40 * DAY) };

    const startedLately = await archived(forTask(await aTask(finished)), {
      grantedAt: ago(40 * DAY),
      completedAt: ago(40 * DAY),
    });
    await startedFrom(startedLately, ago(35 * DAY));
    await startedFrom(startedLately, ago(5 * DAY));

    const startedLongAgo = await archived(forTask(await aTask(finished)), {
      grantedAt: ago(40 * DAY),
      completedAt: ago(40 * DAY),
    });
    await startedFrom(startedLongAgo, ago(31 * DAY));

    const superseding = await aTask();
    const supersededButStarted = await archived(forTask(superseding), {
      grantedAt: ago(3 * HOUR),
      completedAt: ago(3 * HOUR),
    });
    await archived(forTask(superseding), {
      grantedAt: ago(2 * HOUR),
      completedAt: ago(2 * HOUR),
    });
    await startedFrom(supersededButStarted, ago(DAY));

    const ofADeletedTask = await archived(
      forTask(await deletedHolder(forTask)),
      {
        grantedAt: ago(2 * DAY),
        completedAt: ago(2 * DAY),
      },
    );
    await startedFrom(ofADeletedTask, ago(DAY));

    const due = await dueNow();

    expect(due.has(startedLately.id.value)).toBe(false);
    expect(due.has(supersededButStarted.id.value)).toBe(false);
    expect(due.get(startedLongAgo.id.value)?.lastStartedFromAt).toEqual(
      ago(31 * DAY),
    );
    expect(due.get(ofADeletedTask.id.value)).toEqual({
      holder: null,
      supersededAt: null,
      olderStored: false,
      lastStartedFromAt: ago(DAY),
      pinned: false,
    });

    for (const archive of [startedLongAgo, ofADeletedTask]) {
      const found = present(await archives.find(archive.id));
      const facts = due.get(archive.id.value);

      expect(facts && found.removableAt(NOW, facts)).toBe(true);
    }
  });

  it('releases an archive an hour after a newer one of the same work is completed', async () => {
    const taskId = await aTask();
    const superseded = await archived(forTask(taskId), {
      grantedAt: ago(3 * HOUR),
      completedAt: ago(3 * HOUR),
    });
    const current = await archived(forTask(taskId), {
      grantedAt: ago(2 * HOUR),
      completedAt: ago(2 * HOUR),
    });
    const lately = await aTask();
    const justSuperseded = await archived(forTask(lately), {
      grantedAt: ago(HOUR),
      completedAt: ago(HOUR),
    });
    await archived(forTask(lately), {
      grantedAt: ago(10 * 60_000),
      completedAt: ago(10 * 60_000),
    });

    const due = await dueNow();

    expect(due.get(superseded.id.value)?.supersededAt).toEqual(ago(2 * HOUR));
    expect(due.has(current.id.value)).toBe(false);
    expect(due.has(justSuperseded.id.value)).toBe(false);
  });

  it('removes the archive of a task finished past the retention, and keeps the archive of a task opened again', async () => {
    const removedFromStore: string[] = [];
    const failures: unknown[] = [];
    const store: WorkingCopyArchiveStorePort = {
      grantUpload: async () => {
        throw new Error('nothing is uploaded here');
      },
      stored: async () => null,
      grantDownload: async () => {
        throw new Error('nothing is downloaded here');
      },
      remove: async (archive) => {
        removedFromStore.push(archive.id.value);
      },
    };
    const removal = new RemoveReleasedArchives(
      references,
      new DrizzleArchiveReferenceLocks(new DrizzleContext(db)),
      holders,
      archives,
      store,
      new DrizzleSnapshotRemovals(new DrizzleContext(db)),
      { now: () => NOW, sleep: async () => {} },
      {
        debug: () => {},
        info: () => {},
        warn: () => {},
        error: (fields) => failures.push(fields),
      },
    );
    const finished = await archived(
      forTask(
        await aTask({ finishedAt: ago(9 * DAY), updatedAt: ago(9 * DAY) }),
      ),
      { grantedAt: ago(10 * DAY), completedAt: ago(10 * DAY) },
    );
    const reopened = await archived(
      forTask(await aTask({ finishedAt: null, updatedAt: ago(DAY) })),
      { grantedAt: ago(10 * DAY), completedAt: ago(10 * DAY) },
    );

    await removal.processDue();

    expect(failures).toEqual([]);
    expect(await archives.find(finished.id)).toBeNull();
    expect(removedFromStore).toContain(finished.id.value);
    expect(await archives.find(reopened.id)).not.toBeNull();
    expect(removedFromStore).not.toContain(reopened.id.value);
  });

  it('keeps the archive of a task opened again while the removal waits for the lock', async () => {
    const context = new DrizzleContext(db);
    const locks = new DrizzleArchiveReferenceLocks(context);
    const taskId = await aTask({
      finishedAt: ago(9 * DAY),
      updatedAt: ago(9 * DAY),
    });
    const archive = await archived(forTask(taskId), {
      grantedAt: ago(10 * DAY),
      completedAt: ago(10 * DAY),
    });
    let startsWaiting = (): void => {};
    const waits = new Promise<void>((resolve) => {
      startsWaiting = resolve;
    });
    const failures: unknown[] = [];
    const inTheTransaction: boolean[] = [];
    const ownHolders = new ArchiveHolders();
    const work = new DrizzleWorkArchiveHolders(context);
    ownHolders.register({
      owner: work.owner,
      heldOf: async (names) => {
        inTheTransaction.push(context.transacting);

        return work.heldOf(names);
      },
    });
    const removal = new RemoveReleasedArchives(
      {
        due: async () => ({
          due: [present(await references.of(archive.id))],
          next: null,
        }),
        of: (id) => references.of(id),
      },
      {
        referencing: (workspace, each) => locks.referencing(workspace, each),
        removing: (workspace, each) => {
          startsWaiting();

          return locks.removing(workspace, each);
        },
      },
      ownHolders,
      archives,
      partial<WorkingCopyArchiveStorePort>({}),
      partial<SnapshotRemovalsPort>({}),
      { now: () => NOW, sleep: async () => {} },
      partial<LoggerPort>({
        error: (fields) => failures.push(fields),
      }),
    );

    const { pass } = await new DrizzleArchiveReferenceLocks(
      new DrizzleContext(db),
    ).referencing(archive.workspaceId, async () => {
      const removing = removal.processDue();
      await waits;
      await db
        .update(schema.task)
        .set({ finishedAt: null, workingCopyReleasedAt: null })
        .where(eq(schema.task.id, taskId));

      return { pass: removing };
    });
    await pass;

    expect(await archives.find(archive.id)).not.toBeNull();
    expect(inTheTransaction).toEqual([true]);
    expect(failures).toEqual([]);
  });

  it('reads the task on the connection of the removal, so that it needs no second one', async () => {
    const archive = await archived(
      forTask(
        await aTask({ finishedAt: ago(9 * DAY), updatedAt: ago(9 * DAY) }),
      ),
      { grantedAt: ago(10 * DAY), completedAt: ago(10 * DAY) },
    );
    const only = new Pool({
      connectionString: database.url,
      max: 1,
      connectionTimeoutMillis: 1_000,
    });

    try {
      const context = new DrizzleContext(drizzle({ client: only }));
      const ownReferences = new DrizzleArchiveReferences(context);
      const ownHolders = new ArchiveHolders();
      ownHolders.register(new DrizzleWorkArchiveHolders(context));
      const failures: unknown[] = [];

      await new RemoveReleasedArchives(
        {
          due: async () => ({
            due: [present(await ownReferences.of(archive.id))],
            next: null,
          }),
          of: (id) => ownReferences.of(id),
        },
        new DrizzleArchiveReferenceLocks(context),
        ownHolders,
        new DrizzleWorkingCopyArchiveRepository(context, {
          dispatch: async () => {},
        }),
        partial<WorkingCopyArchiveStorePort>({ remove: async () => {} }),
        new DrizzleSnapshotRemovals(context),
        { now: () => NOW, sleep: async () => {} },
        partial<LoggerPort>({ error: (fields) => failures.push(fields) }),
      ).processDue();

      expect(failures).toEqual([]);
    } finally {
      await only.end();
    }
    expect(await archives.find(archive.id)).toBeNull();
  });

  describe('removing the snapshot of an archive kept in a store of the hosts', () => {
    const storageless: WorkingCopyArchiveStorePort = {
      grantUpload: async () => {
        throw new Error('nothing is uploaded here');
      },
      stored: async () => null,
      grantDownload: async () => {
        throw new Error('nothing is downloaded here');
      },
      remove: async () => {
        throw new Error('a snapshot is not in Spotlight’s storage');
      },
    };
    const quiet = {
      debug: () => {},
      info: () => {},
      warn: () => {},
      error: () => {},
    };
    // The app has one DrizzleContext, so the lock's transaction holds every write made under it.
    const removalWith = (
      snapshots: (context: DrizzleContext) => SnapshotRemovalsPort,
      saving = archives,
    ) => {
      const context = new DrizzleContext(db);

      return new RemoveReleasedArchives(
        references,
        new DrizzleArchiveReferenceLocks(context),
        holders,
        saving,
        storageless,
        snapshots(context),
        { now: () => NOW, sleep: async () => {} },
        quiet,
      );
    };
    const ledger = (shared: DrizzleContext) =>
      new DrizzleSnapshotRemovals(shared);
    const queuedFor = (archive: WorkingCopyArchive) =>
      db
        .select()
        .from(schema.snapshotRemoval)
        .where(eq(schema.snapshotRemoval.archiveId, archive.id.value));
    const finishedSnapshot = async () =>
      archived(
        forTask(
          await aTask({ finishedAt: ago(9 * DAY), updatedAt: ago(9 * DAY) }),
        ),
        {
          grantedAt: ago(10 * DAY),
          completedAt: ago(10 * DAY),
          store: 's3://team-a',
        },
      );

    it('queues the snapshot for a host of its store as the archive goes', async () => {
      const finished = await finishedSnapshot();

      await removalWith(ledger).processDue();

      expect(await archives.find(finished.id)).toBeNull();
      expect(await queuedFor(finished)).toEqual([
        expect.objectContaining({ store: 's3://team-a' }),
      ]);
    });

    it('keeps the archive when its snapshot cannot be queued, so the snapshot is never left behind', async () => {
      const finished = await finishedSnapshot();
      const failing: SnapshotRemovalsPort = {
        queue: async () => {
          throw new Error('the queue is gone');
        },
        due: async () => [],
        forget: async () => false,
      };

      await removalWith(() => failing).processDue();

      expect(await archives.find(finished.id)).not.toBeNull();
    });

    it('queues nothing when the archive cannot be removed, as both are written in one transaction', async () => {
      const finished = await finishedSnapshot();
      const conflicting = overriding(archives, {
        save: async () => {
          throw new WorkingCopyArchiveVersionConflictError(finished.id.value);
        },
      });

      await removalWith(ledger, conflicting).processDue();

      expect(await archives.find(finished.id)).not.toBeNull();
      expect(await queuedFor(finished)).toEqual([]);
    });
  });
});

// Last in the file: it adds hundreds of archives due now, which would crowd a single pass of the job above.
describe('finding the archives due for removal', () => {
  const MINUTE = 60_000;

  const startedFromAt = async (archive: WorkingCopyArchive, at: Date) => {
    const runId = randomUUID();

    await insertRuns(db, {
      id: runId,
      workspaceId: 'ws_1',
      harness: 'dev',
      state: 'completed',
      endedAt: new Date(),
      ...requestedByTask(randomUUID()),
      spec: {},
      startedFromArchiveId: archive.id.value,
      startedFromCheckouts: [],
      startedFromAttempt: 1,
      startedFromAt: at,
    });

    return runId;
  };

  const pin = async (archive: WorkingCopyArchive) => {
    const holder = `replay-set:${randomUUID()}`;

    await db
      .insert(schema.startingPointHold)
      .values({ holder, workspaceId: 'ws_1' });
    await db.insert(schema.startingPointHoldRun).values({
      holder,
      workspaceId: 'ws_1',
      runId: await startedFromAt(archive, ago(60 * DAY)),
    });
  };

  const HOLDERS: Record<string, () => Promise<WorkingCopyKey>> = {
    'a deleted task': async () => forTask(await deletedHolder(forTask)),
    'a deleted chat': async () => forChat(await deletedHolder(forChat)),
    'an open task': async () => forTask(await aTask()),
    'an open chat': async () => forChat(await aChat()),
    'a task finished exactly the retention ago': async () =>
      forTask(
        await aTask({ finishedAt: ago(7 * DAY), updatedAt: ago(7 * DAY) }),
      ),
    'a task finished lately': async () =>
      forTask(
        await aTask({ finishedAt: ago(2 * DAY), updatedAt: ago(2 * DAY) }),
      ),
    'a chat released long ago': async () =>
      forChat(await aChat(null, ago(9 * DAY))),
  };
  const COMPLETED = [ago(2 * HOUR), ago(7 * DAY), ago(40 * DAY)];
  const SUPERSEDED = [null, ago(HOUR), ago(10 * MINUTE)];
  const STARTED_FROM = [null, ago(5 * DAY), ago(30 * DAY)];
  // Another archive of the same work, older than each of COMPLETED.
  const OLDER = [
    null,
    { grantedAt: ago(50 * DAY), completedAt: ago(50 * DAY) },
    { grantedAt: ago(50 * DAY) },
  ];
  const GRANTED_INCOMPLETE = [ago(DAY), ago(DAY - MINUTE), ago(HOUR)];

  // Every archive in the table, with the facts of each read apart from the query under test.
  const removableNow = async (): Promise<Set<string>> => {
    const rows = await db
      .select({ id: schema.workingCopyArchive.id })
      .from(schema.workingCopyArchive);
    const removable = new Set<string>();

    for (const { id } of rows) {
      const archiveId = WorkingCopyArchiveId.of(id);
      const archive = present(await archives.find(archiveId));
      const reference = present(await references.of(archiveId));
      const held = await holders.stateOf([reference.workingCopyKey]);
      const facts: ArchiveFacts = {
        holder: held.get(reference.workingCopyKey.value) ?? null,
        supersededAt: reference.supersededAt,
        olderStored: reference.olderStored,
        lastStartedFromAt: reference.lastStartedFromAt,
        pinned: reference.pinned,
      };

      if (archive.removableAt(NOW, facts)) {
        removable.add(id);
      }
    }

    return removable;
  };

  const everyDue = async (pageSize: number): Promise<string[]> => {
    const found: string[] = [];
    let after: ArchiveCursor | null = null;

    do {
      const page = await references.due(
        WorkingCopyArchive.removalCutoffs(NOW),
        after,
        pageSize,
      );

      found.push(...page.due.map((each) => each.id.value));
      after = page.next;
    } while (after);

    return found;
  };

  it('finds every archive the aggregate would remove now, across the states an archive can be in, and leaves out most of the rest', async () => {
    const classes = new Map<string, WorkingCopyArchive>();

    for (const [holderName, holder] of Object.entries(HOLDERS)) {
      for (const grantedAt of GRANTED_INCOMPLETE) {
        classes.set(
          `${holderName}, granted ${grantedAt.toISOString()}, incomplete`,
          await archived(await holder(), { grantedAt }),
        );
      }

      for (const completedAt of COMPLETED) {
        for (const supersededAt of SUPERSEDED) {
          for (const startedFrom of STARTED_FROM) {
            for (const pinned of [false, true]) {
              for (const older of OLDER) {
                // What a run started from or a set pins stays for that alone; the older one matters only without them.
                if (older && (pinned || startedFrom === STARTED_FROM[1])) {
                  continue;
                }

                const key = await holder();
                const archive = await archived(key, {
                  grantedAt: completedAt,
                  completedAt,
                });

                if (older) {
                  await archived(key, older);
                }

                if (supersededAt) {
                  await archived(key, {
                    grantedAt: completedAt,
                    completedAt: supersededAt,
                  });
                }

                if (startedFrom) {
                  await startedFromAt(archive, startedFrom);
                }

                if (pinned) {
                  await pin(archive);
                }

                classes.set(
                  `${holderName}, completed ${completedAt.toISOString()}, superseded ${supersededAt?.toISOString()}, started from ${startedFrom?.toISOString()}, pinned ${pinned}, older ${older ? (older.completedAt?.toISOString() ?? 'incomplete') : 'none'}`,
                  archive,
                );
              }
            }
          }
        }
      }
    }

    const removable = await removableNow();
    const due = await everyDue(37);
    const missed = [...classes]
      .filter(
        ([, archive]) =>
          removable.has(archive.id.value) && !due.includes(archive.id.value),
      )
      .map(([name]) => name);
    const total = (
      await db
        .select({ id: schema.workingCopyArchive.id })
        .from(schema.workingCopyArchive)
    ).length;

    // Each way to become removable is in the matrix, at its cutoff, so the guard is never vacuous.
    const at = (ms: number | null) =>
      ms === null ? undefined : ago(ms).toISOString();
    for (const name of [
      `a deleted task, completed ${at(2 * HOUR)}, superseded undefined, started from ${at(5 * DAY)}, pinned true, older none`,
      `an open chat, completed ${at(2 * HOUR)}, superseded ${at(HOUR)}, started from undefined, pinned false, older none`,
      `a task finished exactly the retention ago, completed ${at(7 * DAY)}, superseded undefined, started from ${at(30 * DAY)}, pinned false, older none`,
      `a task finished exactly the retention ago, completed ${at(7 * DAY)}, superseded undefined, started from undefined, pinned false, older incomplete`,
      `an open task, granted ${at(DAY)}, incomplete`,
    ]) {
      expect(removable.has(present(classes.get(name)).id.value), name).toBe(
        true,
      );
    }
    expect(
      removable.has(
        present(
          classes.get(
            `a task finished exactly the retention ago, completed ${at(7 * DAY)}, superseded undefined, started from undefined, pinned false, older ${at(50 * DAY)}`,
          ),
        ).id.value,
      ),
    ).toBe(false);
    expect(missed).toEqual([]);
    expect([...removable].filter((id) => !due.includes(id))).toEqual([]);
    expect(new Set(due).size).toBe(due.length);
    expect(due.length).toBeLessThan(total * 0.75);
  }, 300_000);

  it.each([
    ['in Spotlight’s storage', undefined],
    ['in a store of the hosts', 's3://team-a'],
  ])(
    'keeps the newest archive %s of a finished task while an older one of its own workspace is stored',
    async (_place, store) => {
      const key = forTask(
        await aTask({ finishedAt: ago(40 * DAY), updatedAt: ago(40 * DAY) }),
      );
      const at = (completedAt: Date) => ({
        grantedAt: completedAt,
        completedAt,
        ...(nonEmpty(store) ? { store } : {}),
      });
      const older = await archived(key, at(ago(42 * DAY)));
      const newest = await archived(key, at(ago(41 * DAY)));
      const elsewhere = await archived(key, at(ago(41.5 * DAY)), 'ws_2');
      await archived(key, { grantedAt: ago(43 * DAY) });
      await startedFromAt(older, ago(5 * DAY));

      expect((await references.of(newest.id))?.olderStored).toBe(true);
      expect((await references.of(older.id))?.olderStored).toBe(false);
      // Neither the archives of another workspace nor an upload that never finished count.
      expect((await references.of(elsewhere.id))?.olderStored).toBe(false);
      expect((await references.of(elsewhere.id))?.supersededAt).toBeNull();

      const whileOlder = await everyDue(500);

      expect(whileOlder).not.toContain(newest.id.value);
      expect(whileOlder).not.toContain(older.id.value);
      expect(whileOlder).toContain(elsewhere.id.value);

      await archives.save(
        present(await archives.find(older.id)).remove(NOW, {
          holder: null,
          supersededAt: null,
          olderStored: false,
          lastStartedFromAt: null,
          pinned: false,
        }),
      );

      expect((await references.of(newest.id))?.olderStored).toBe(false);
      expect(await everyDue(500)).toContain(newest.id.value);
    },
  );

  it('leaves out an archive no rule lets go of yet', async () => {
    const carryingOn = await archived(forTask(await aTask()), {
      grantedAt: ago(2 * HOUR),
      completedAt: ago(2 * HOUR),
    });
    const pinnedLongAgo = await archived(
      forTask(
        await aTask({ finishedAt: ago(40 * DAY), updatedAt: ago(40 * DAY) }),
      ),
      { grantedAt: ago(40 * DAY), completedAt: ago(40 * DAY) },
    );
    await pin(pinnedLongAgo);
    const startedLately = await archived(
      forTask(
        await aTask({ finishedAt: ago(40 * DAY), updatedAt: ago(40 * DAY) }),
      ),
      { grantedAt: ago(40 * DAY), completedAt: ago(40 * DAY) },
    );
    await startedFromAt(startedLately, ago(5 * DAY));
    const uploading = await archived(forTask(await aTask()), {
      grantedAt: ago(HOUR),
    });

    const due = await everyDue(500);

    for (const archive of [
      carryingOn,
      pinnedLongAgo,
      startedLately,
      uploading,
    ]) {
      expect(due).not.toContain(archive.id.value);
    }
  });
});

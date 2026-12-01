import { randomUUID } from 'node:crypto';

import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { SystemClock } from '@platform/time/system-clock';
import { AnnounceRunUsageHandler } from '@runs/application/commands/handlers/announce-run-usage.handler';
import { AnnounceRunUsageCommand } from '@runs/application/commands/run-usage-announcement.commands';
import { RecordRunUsage } from '@runs/application/events/handlers/record-run-usage.handler';
import type { HarnessLaunchPort } from '@runs/application/ports/harness-launch.port';
import { RecordMissingRunUsage } from '@runs/application/services/record-missing-run-usage.service';
import { RunReadModel } from '@runs/application/services/run-read-model.service';
import { RecordedRunUsage } from '@runs/domain/entities/recorded-run-usage.entity';
import { RunUsageRecorded } from '@runs/domain/events/run-usage-recorded.event';
import { RunAttempt } from '@runs/domain/value-objects/run-attempt.vo';
import {
  RunUsage,
  UnknownRunUsage,
} from '@runs/domain/value-objects/run-usage.vo';
import { DrizzleRunJournal } from '@runs/infrastructure/persistence/drizzle/ledgers/run-journal.ledger';
import { DrizzleRunUsages } from '@runs/infrastructure/persistence/drizzle/ledgers/run-usages.ledger';
import { DrizzleRunFactsReader } from '@runs/infrastructure/persistence/drizzle/readers/run-facts.reader';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { InvalidModelUsageError } from '@shared-kernel/domain/exceptions/invalid-model-usage.error';
import { firstOf } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';
import { insertRuns } from './support/ended-runs';
import { silentLogger } from './support/logger';
import { measuredUsageRow } from './support/run-usages';
import { requestedByChat } from './support/runs';
import * as schema from './support/schema';

let database: TestDatabase;
let db: DrizzleDatabase;
let context: DrizzleContext;
let journal: DrizzleRunJournal;
let usages: DrizzleRunUsages;
let recording: RecordRunUsage;
let announcing: AnnounceRunUsageHandler;
let facts: RunReadModel;
const raised: DomainEvent[] = [];

beforeAll(async () => {
  database = await openDatabase('run_usage_recorded_late');
  db = database.db;
  context = new DrizzleContext(db);
  journal = new DrizzleRunJournal(context, new SystemClock());
  usages = new DrizzleRunUsages(context, {
    dispatch: async (events) =>
      context.afterCommit(() => raised.push(...events)),
  });
  facts = new RunReadModel(
    new DrizzleRunFactsReader(context),
    new SystemClock(),
  );
  announcing = new AnnounceRunUsageHandler(usages, silentLogger);
  recording = new RecordRunUsage(
    usages,
    partial<HarnessLaunchPort>({ skillHomes: () => ['.claude/skills'] }),
    silentLogger,
  );
}, 60_000);

afterAll(async () => {
  await database.close();
});

const MINUTE = 60_000;

const missingAt = (now: Date, using = recording, logger = silentLogger) =>
  new RecordMissingRunUsage(
    usages,
    using,
    { now: () => now, sleep: async () => {} },
    logger,
  );

const SPEC = {
  command: { executable: 'sh', args: [] },
  briefing: 'do the thing',
  handover: { options: [], noteLimit: 0 },
  resume: {},
};

const UNREADABLE_SPEC = { briefing: 'do the thing' };

interface ChatRun {
  readonly noted: boolean;
  readonly spec?: object;
  readonly requesterKind?: string;
  readonly writtenAt?: Date;
}

const chatRun = async (
  endedAt: Date | null,
  {
    noted,
    spec = SPEC,
    requesterKind,
    writtenAt = endedAt ?? undefined,
  }: ChatRun = { noted: true },
) => {
  const chatId = randomUUID();
  const runId = randomUUID();

  await db.insert(schema.chat).values({
    id: chatId,
    workspaceId: 'ws_1',
    teamId: 'team_1',
    startedById: 'user_1',
    title: 'Planning',
    harness: 'dev',
  });
  const row: typeof schema.run.$inferInsert = {
    id: runId,
    workspaceId: 'ws_1',
    harness: 'dev',
    ...requestedByChat(chatId),
    state: endedAt ? 'completed' : 'claimed',
    endedAt,
    exitCode: endedAt ? 0 : null,
    spec,
    updatedAt: writtenAt,
    ...(requesterKind === undefined ? {} : { requesterKind }),
  };

  if (noted) {
    await insertRuns(db, row);
  } else {
    await db.insert(schema.run).values(row);
  }
  await journal.append(RunAttempt.of(RunId.of(runId), 1), [
    {
      seq: 1,
      type: 'step.ended',
      at: new Date(Date.UTC(2026, 8, 17, 9, 0, 0)),
      message: 'one',
    },
  ]);

  return RunId.of(runId);
};

const usageRows = (runId: RunId) =>
  db
    .select({
      unknownBecause: schema.runUsage.unknownBecause,
      steps: schema.runUsage.steps,
    })
    .from(schema.runUsage)
    .where(eq(schema.runUsage.runId, runId.value));

const announcedFor = (runId: RunId) =>
  raised.filter(
    (each): each is RunUsageRecorded =>
      each instanceof RunUsageRecorded && each.runId.value === runId.value,
  );

const dueRows = (runId: RunId) =>
  db
    .select({ notedAt: schema.runUsageDue.notedAt })
    .from(schema.runUsageDue)
    .where(eq(schema.runUsageDue.runId, runId.value));

describe('recording the usage of a run that ended without any', () => {
  it('sweeps for runs that ended before their usage was noted as due, records it once due, however long ago they ended, and leaves runs that are still going or ended too recently', async () => {
    const now = new Date(Date.UTC(2026, 0, 10, 12, 0));
    const unnoted = { noted: false };
    const late = await chatRun(new Date(now.getTime() - 20 * MINUTE), unnoted);
    const recent = await chatRun(new Date(now.getTime() - 5 * MINUTE), unnoted);
    const going = await chatRun(null, unnoted);
    const forgotten = await chatRun(
      new Date(now.getTime() - 400 * 24 * 60 * MINUTE),
      unnoted,
    );

    await missingAt(now).processDue();

    for (const recorded of [late, forgotten]) {
      expect(await usageRows(recorded)).toEqual([
        { unknownBecause: null, steps: 1 },
      ]);
      expect(announcedFor(recorded)).toHaveLength(1);
      expect(await dueRows(recorded)).toEqual([]);
    }
    for (const left of [recent, going]) {
      expect(await usageRows(left)).toEqual([]);
    }
    expect(await dueRows(going)).toEqual([]);
    expect(await dueRows(recent)).toHaveLength(1);
  });

  it('sweeps again on every look from shortly before the last sweep, so a run that code of an older version ended after the first sweep, with no due row, still gets its usage', async () => {
    const now = new Date(Date.UTC(2026, 0, 10, 13, 0));
    const lastSwept = present(
      firstOf(await db.select().from(schema.runUsageSweep)),
    ).sweptAt;
    const endedByOlderCode = await chatRun(
      new Date(now.getTime() - 20 * MINUTE),
      { noted: false },
    );
    const writtenBeforeTheOverlap = await chatRun(
      new Date(lastSwept.getTime() - RunUsage.SWEEP_OVERLAP_MS - MINUTE),
      { noted: false },
    );

    await missingAt(now).processDue();

    expect(await usageRows(endedByOlderCode)).toEqual([
      { unknownBecause: null, steps: 1 },
    ]);
    expect(announcedFor(endedByOlderCode)).toHaveLength(1);
    expect(await dueRows(endedByOlderCode)).toEqual([]);
    expect(await usageRows(writtenBeforeTheOverlap)).toEqual([]);
    expect(await dueRows(writtenBeforeTheOverlap)).toEqual([]);
    expect(
      (await db.select().from(schema.runUsageSweep)).map(
        (each) => each.sweptAt,
      ),
    ).toEqual([now]);
  });

  it('sweeps by when the run was stored as ended, so a run that code of an older version ended after the last sweep with an end time from hours before, when it paused, still gets its usage from 15 minutes after it was stored', async () => {
    const now = new Date(Date.UTC(2026, 0, 10, 14, 0));
    const lastSwept = present(
      firstOf(await db.select().from(schema.runUsageSweep)),
    ).sweptAt;
    const pausedAt = new Date(
      lastSwept.getTime() - RunUsage.SWEEP_OVERLAP_MS - 180 * MINUTE,
    );
    const endedAsItPaused = await chatRun(pausedAt, {
      noted: false,
      writtenAt: new Date(now.getTime() - 20 * MINUTE),
    });
    const storedJustNow = await chatRun(pausedAt, {
      noted: false,
      writtenAt: new Date(now.getTime() - 5 * MINUTE),
    });

    await missingAt(now).processDue();

    expect(await usageRows(endedAsItPaused)).toEqual([
      { unknownBecause: null, steps: 1 },
    ]);
    expect(announcedFor(endedAsItPaused)).toHaveLength(1);
    expect(await dueRows(endedAsItPaused)).toEqual([]);
    expect(await usageRows(storedJustNow)).toEqual([]);
    expect(await dueRows(storedJustNow)).toEqual([
      { notedAt: new Date(now.getTime() - 5 * MINUTE) },
    ]);
  });

  it('sweeps in pages, noting at most as many runs as it may on each look and moving its mark only past the runs it noted', async () => {
    const now = new Date(Date.UTC(2026, 0, 10, 15, 0));
    const first = await chatRun(new Date(now.getTime() - 30 * MINUTE), {
      noted: false,
    });
    const second = await chatRun(new Date(now.getTime() - 25 * MINUTE), {
      noted: false,
    });
    const third = await chatRun(new Date(now.getTime() - 20 * MINUTE), {
      noted: false,
    });
    const mark = async () =>
      (await db.select().from(schema.runUsageSweep)).map(
        (each) => each.sweptAt,
      );

    expect(
      await usages.sweepEndedWithoutUsage(now, RunUsage.SWEEP_OVERLAP_MS, 2),
    ).toBe(2);
    expect(await dueRows(first)).toHaveLength(1);
    expect(await dueRows(second)).toHaveLength(1);
    expect(await dueRows(third)).toEqual([]);
    expect(await mark()).toEqual([new Date(now.getTime() - 25 * MINUTE)]);

    expect(
      await usages.sweepEndedWithoutUsage(now, RunUsage.SWEEP_OVERLAP_MS, 2),
    ).toBe(1);
    expect(await dueRows(third)).toHaveLength(1);
    expect(await mark()).toEqual([now]);

    await missingAt(new Date(now.getTime() + MINUTE)).processDue();

    for (const swept of [first, second, third]) {
      expect(await usageRows(swept)).toEqual([
        { unknownBecause: null, steps: 1 },
      ]);
    }
  });

  it('records the usage of a run noted as due when it ended, once the usage is due', async () => {
    const now = new Date(Date.UTC(2026, 0, 11, 12, 0));
    const ended = await chatRun(
      new Date(now.getTime() - 400 * 24 * 60 * MINUTE),
      { noted: false },
    );

    await usages.noteDue(ended, new Date(now.getTime() - 5 * MINUTE));
    await missingAt(new Date(now.getTime() + 5 * MINUTE)).processDue();

    expect(await usageRows(ended)).toEqual([]);

    await missingAt(new Date(now.getTime() + 11 * MINUTE)).processDue();

    expect(await usageRows(ended)).toEqual([
      { unknownBecause: null, steps: 1 },
    ]);
    expect(await dueRows(ended)).toEqual([]);
  });

  it('leases a run due to one job at a time, until its usage is due again', async () => {
    const now = new Date(Date.UTC(2026, 0, 12, 12, 0));
    const ended = await chatRun(new Date(now.getTime() - 20 * MINUTE));

    await usages.noteDue(ended, new Date(now.getTime() - 20 * MINUTE));

    const leased = async (at: Date) =>
      (
        await usages.leaseDue(
          new Date(at.getTime() - RunUsage.DUE_MS),
          at,
          1_000,
        )
      )
        .map((each) => each.runId.value)
        .filter((each) => each === ended.value);

    const [one, other] = await Promise.all([leased(now), leased(now)]);

    expect([...one, ...other]).toEqual([ended.value]);
    expect(await leased(new Date(now.getTime() + 14 * MINUTE))).toEqual([]);
    expect(await leased(new Date(now.getTime() + 16 * MINUTE))).toEqual([
      ended.value,
    ]);
  });

  it('counts the usage of a run once, whether it ends normally, late or both at once', async () => {
    const now = new Date(Date.UTC(2026, 1, 10, 12, 0));
    const recorded = await chatRun(new Date(now.getTime() - 20 * MINUTE));
    const racing = await chatRun(new Date(now.getTime() - 20 * MINUTE));

    await recording.recordUsageOf(recorded);
    await missingAt(now).processDue();
    await Promise.all([
      recording.recordUsageOf(racing),
      missingAt(new Date(now.getTime() + MINUTE)).processDue(),
      recording.recordUsageOf(racing),
    ]);
    await missingAt(new Date(now.getTime() + 2 * MINUTE)).processDue();

    for (const run of [recorded, racing]) {
      expect(await usageRows(run)).toHaveLength(1);
      expect(announcedFor(run)).toHaveLength(1);
    }
  });

  it('keeps the usage of a run whose journal could not be read as unknown, records nothing more, and announces it so again', async () => {
    const now = new Date(Date.UTC(2026, 2, 10, 12, 0));
    const unreadable = await chatRun(new Date(now.getTime() - 20 * MINUTE));

    await usages.record(unreadable, (read) =>
      RecordedRunUsage.of({
        run: read.run,
        readings: () => {
          throw new InvalidModelUsageError('counts calls as whole numbers');
        },
        skillHomes: [],
      }),
    );
    await missingAt(now).processDue();

    expect(await usageRows(unreadable)).toEqual([
      { unknownBecause: 'journal-unreadable', steps: null },
    ]);

    let after: string | null = null;
    let announced = 0;

    do {
      const page = await announcing.execute(
        new AnnounceRunUsageCommand(new Date(0), after, 200),
      );

      announced += page.announced;
      after = page.next;
    } while (after !== null);

    expect(announced).toBeGreaterThanOrEqual(1);
    expect(announcedFor(unreadable).map((each) => each.usage)).toEqual(
      Array.from({ length: 2 }, () =>
        UnknownRunUsage.because('journal-unreadable'),
      ),
    );
  });

  it('gives every ended run exactly one usage and one announcement, however it ended and even where its run facts cannot be read', async () => {
    const now = new Date(Date.UTC(2026, 3, 10, 12, 0));
    const ended = new Date(now.getTime() - 20 * MINUTE);
    const noted = await chatRun(ended);
    const recordedOnEnding = await chatRun(ended);
    const unnoted = await chatRun(ended, { noted: false });
    const unreadable = await chatRun(ended, {
      noted: true,
      spec: UNREADABLE_SPEC,
    });

    await expect(facts.of([unreadable])).rejects.toBeInstanceOf(
      InconsistentStateError,
    );

    await recording.recordUsageOf(recordedOnEnding);
    await missingAt(now).processDue();

    const later = new Date(now.getTime() + 30 * MINUTE);
    const endedByOlderCode = await chatRun(
      new Date(later.getTime() - 20 * MINUTE),
      { noted: false },
    );
    const unreadableByOlderCode = await chatRun(
      new Date(later.getTime() - 20 * MINUTE),
      { noted: false, spec: UNREADABLE_SPEC },
    );

    for (let look = 0; look <= RunUsage.RECORDING_ATTEMPTS; look += 1) {
      await missingAt(
        new Date(later.getTime() + look * (RunUsage.DUE_MS + 1)),
      ).processDue();
    }

    for (const run of [
      noted,
      recordedOnEnding,
      unnoted,
      unreadable,
      endedByOlderCode,
      unreadableByOlderCode,
    ]) {
      expect(await usageRows(run)).toEqual([
        { unknownBecause: null, steps: 1 },
      ]);
      expect(announcedFor(run)).toHaveLength(1);
      expect(await dueRows(run)).toEqual([]);
    }
  });

  it('records the usage of a run whose run facts cannot be read as unknown, with its announcement, once recording it kept failing', async () => {
    const now = new Date(Date.UTC(2026, 4, 10, 12, 0));
    const unreadable = await chatRun(new Date(now.getTime() - 20 * MINUTE), {
      noted: true,
      spec: UNREADABLE_SPEC,
    });
    const error = vi.fn<LoggerPort['error']>();
    const failing = new RecordRunUsage(
      usages,
      partial<HarnessLaunchPort>({
        skillHomes: () => {
          throw new Error('the harness catalog is unavailable');
        },
      }),
      silentLogger,
    );

    for (let look = 0; look < RunUsage.RECORDING_ATTEMPTS + 2; look += 1) {
      await missingAt(
        new Date(now.getTime() + look * (RunUsage.DUE_MS + 1)),
        failing,
        { ...silentLogger, error },
      ).processDue();
    }

    expect(await usageRows(unreadable)).toEqual([
      { unknownBecause: 'recording-failed', steps: null },
    ]);
    expect(announcedFor(unreadable).map((each) => each.usage)).toEqual([
      UnknownRunUsage.because('recording-failed'),
    ]);
    expect(await dueRows(unreadable)).toEqual([]);
    expect(
      error.mock.calls
        .filter(([fields]) => fields.runId === unreadable.value)
        .map(([, message]) => message),
    ).toEqual([
      ...Array.from(
        { length: RunUsage.RECORDING_ATTEMPTS - 1 },
        () =>
          'The usage of an ended run could not be recorded, and Spotlight tries again later',
      ),
      'The usage of an ended run could not be recorded, so Spotlight recorded it as unknown',
    ]);
  });

  it('stops trying, once, where a run noted as due has not ended', async () => {
    const now = new Date(Date.UTC(2026, 5, 10, 12, 0));
    const going = await chatRun(null, { noted: false });
    const warn = vi.fn<LoggerPort['warn']>();

    await usages.noteDue(going, new Date(now.getTime() - 20 * MINUTE));
    for (let look = 0; look < 2; look += 1) {
      await missingAt(
        new Date(now.getTime() + look * (RunUsage.DUE_MS + 1)),
        recording,
        { ...silentLogger, warn },
      ).processDue();
    }

    expect(await usageRows(going)).toEqual([]);
    expect(await dueRows(going)).toEqual([]);
    expect(
      warn.mock.calls.filter(([fields]) => fields.runId === going.value),
    ).toHaveLength(1);
  });

  it('records the usage of a run whose stored run cannot be read as unknown without announcing it, says so once, and announces it once the run is repaired', async () => {
    const now = new Date(Date.UTC(2026, 5, 20, 12, 0));
    const unreadable = await chatRun(new Date(now.getTime() - 20 * MINUTE), {
      noted: true,
      requesterKind: 'Planning Chat',
    });
    const error = vi.fn<LoggerPort['error']>();

    for (let look = 0; look < RunUsage.RECORDING_ATTEMPTS + 2; look += 1) {
      await missingAt(
        new Date(now.getTime() + look * (RunUsage.DUE_MS + 1)),
        recording,
        { ...silentLogger, error },
      ).processDue();
    }

    expect(await usageRows(unreadable)).toEqual([
      { unknownBecause: 'recording-failed', steps: null },
    ]);
    expect(announcedFor(unreadable)).toEqual([]);
    expect(await dueRows(unreadable)).toEqual([]);
    expect(
      error.mock.calls
        .filter(([fields]) => fields.runId === unreadable.value)
        .map(([, message]) => message),
    ).toEqual([
      ...Array.from(
        { length: RunUsage.RECORDING_ATTEMPTS - 1 },
        () =>
          'The usage of an ended run could not be recorded, and Spotlight tries again later',
      ),
      'The stored run cannot be read, so Spotlight recorded its usage as unknown without announcing it. Announce it from the admin API once the run is repaired',
    ]);

    const announceAll = async () => {
      let after: string | null = null;

      do {
        const page = await announcing.execute(
          new AnnounceRunUsageCommand(new Date(0), after, 200),
        );

        after = page.next;
      } while (after !== null);
    };

    await announceAll();

    expect(announcedFor(unreadable)).toEqual([]);

    await db
      .update(schema.run)
      .set({ requesterKind: 'chat' })
      .where(eq(schema.run.id, unreadable.value));
    await announceAll();

    expect(announcedFor(unreadable).map((each) => each.usage)).toEqual([
      UnknownRunUsage.because('recording-failed'),
    ]);
  });

  it('announces every page of recorded usage again, skipping a run that cannot be read', async () => {
    const now = new Date(Date.UTC(2026, 6, 10, 12, 0));
    const readable = await chatRun(new Date(now.getTime() - 20 * MINUTE));
    const unreadable = await chatRun(new Date(now.getTime() - 20 * MINUTE), {
      noted: true,
      requesterKind: 'Planning Chat',
    });

    await recording.recordUsageOf(readable);
    await db
      .insert(schema.runUsage)
      .values(
        measuredUsageRow({ runId: unreadable.value, attempt: 1, steps: 1 }),
      );

    const pages: number[] = [];
    let after: string | null = null;

    do {
      const page = await announcing.execute(
        new AnnounceRunUsageCommand(new Date(0), after, 1),
      );

      pages.push(page.announced);
      after = page.next;
    } while (after !== null);

    expect(pages).toContain(0);
    expect(announcedFor(readable)).toHaveLength(2);
    expect(announcedFor(unreadable)).toEqual([]);
  });
});

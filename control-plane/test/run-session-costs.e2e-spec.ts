import { randomUUID } from 'node:crypto';

import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { SystemClock } from '@platform/time/system-clock';
import { RecordRunUsage } from '@runs/application/events/handlers/record-run-usage.handler';
import type { HarnessLaunchPort } from '@runs/application/ports/harness-launch.port';
import { Money } from '@runs/domain/value-objects/money.vo';
import { RunAttempt } from '@runs/domain/value-objects/run-attempt.vo';
import { DrizzleRunJournal } from '@runs/infrastructure/persistence/drizzle/ledgers/run-journal.ledger';
import { DrizzleRunUsages } from '@runs/infrastructure/persistence/drizzle/ledgers/run-usages.ledger';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';
import {
  connected,
  entryOf,
  type HarnessEvent,
} from './support/harness-events';
import { silentLogger } from './support/logger';
import { runJournalsOver } from './support/run-facts';
import { requestedByChat } from './support/runs';
import * as schema from './support/schema';

let database: TestDatabase;
let db: DrizzleDatabase;
let context: DrizzleContext;
let journal: DrizzleRunJournal;
let recording: RecordRunUsage;

beforeAll(async () => {
  database = await openDatabase('run_session_costs');
  db = database.db;
  context = new DrizzleContext(db);
  journal = new DrizzleRunJournal(context, new SystemClock());
  recording = new RecordRunUsage(
    new DrizzleRunUsages(context, { dispatch: async () => {} }),
    partial<HarnessLaunchPort>({ skillHomes: () => [] }),
    silentLogger,
  );
}, 60_000);

afterAll(async () => {
  await database.close();
});

const total = (
  amount: unknown,
  session = 'session_1',
  cost: Record<string, unknown> = {},
): HarnessEvent => ({
  type: 'context.changed',
  data: {
    session,
    used: 1_000,
    size: 200_000,
    cost: { amount, currency: 'USD', ...cost },
  },
});

const guessed = (amount: number) =>
  total(amount, 'session_1', { guessed: true });

const unsaid: HarnessEvent = {
  type: 'context.changed',
  data: { session: 'session_1', used: 1_000, size: 200_000 },
};

let minute = 0;

const runOf = async (
  chatId: string,
  attempts: readonly (readonly HarnessEvent[])[],
  ended = true,
): Promise<RunId> => {
  const id = randomUUID();

  minute += 1;
  const at = new Date(Date.UTC(2026, 8, 17, 9, minute));

  await db.insert(schema.run).values({
    id,
    workspaceId: 'ws_1',
    harness: 'dev',
    ...requestedByChat(chatId),
    state: ended ? 'completed' : 'claimed',
    attempt: attempts.length,
    createdAt: at,
    endedAt: ended ? at : null,
    exitCode: ended ? 0 : null,
    spec: {},
  });

  if (ended) {
    await db.insert(schema.runUsageDue).values({ runId: id, notedAt: at });
  }

  for (const [index, events] of attempts.entries()) {
    await journal.append(
      RunAttempt.of(RunId.of(id), index + 1),
      [connected(), ...events].map((event, seq) => ({
        ...entryOf(seq + 1, at, event),
      })),
    );
  }

  return RunId.of(id);
};

const recordedOf = async (runId: RunId) => {
  await recording.recordUsageOf(runId);

  return keptOf(runId);
};

const keptOf = async (runId: RunId) => {
  const [row] = await db
    .select({ cost: schema.runUsage.harnessCost, spent: schema.runUsage.spent })
    .from(schema.runUsage)
    .where(eq(schema.runUsage.runId, runId.value));

  return row;
};

const usd = (amount: number) => ({
  cost: amount,
  spent: { costs: [{ amount, currency: 'USD' }], unpriced: 0 },
});

describe('what a run costs that continues a session', () => {
  it('is what the run added to the running total, for each run of a chat', async () => {
    const chatId = randomUUID();

    expect(await recordedOf(await runOf(chatId, [[total(0.5)]]))).toEqual(
      usd(0.5),
    );
    expect(
      await recordedOf(await runOf(chatId, [[total(0.625), total(0.75)]])),
    ).toEqual(usd(0.25));
    expect(await recordedOf(await runOf(chatId, [[total(1.75)]]))).toEqual(
      usd(1),
    );
  });

  it('counts both attempts of a run that was taken up again, once', async () => {
    const chatId = randomUUID();

    await recordedOf(await runOf(chatId, [[total(0.5)]]));

    expect(
      await recordedOf(await runOf(chatId, [[total(0.75)], [total(1)]])),
    ).toEqual(usd(0.5));
  });

  it('is the whole total in a new session, and after it only what a run adds', async () => {
    const chatId = randomUUID();

    await recordedOf(await runOf(chatId, [[total(0.5)]]));

    expect(
      await recordedOf(await runOf(chatId, [[total(0.75, 'session_2')]])),
    ).toEqual(usd(0.75));
    expect(
      await recordedOf(await runOf(chatId, [[total(1, 'session_2')]])),
    ).toEqual(usd(0.25));
  });

  it('takes nothing off for a session of another chat', async () => {
    await recordedOf(await runOf(randomUUID(), [[total(0.5)]]));

    expect(
      await recordedOf(await runOf(randomUUID(), [[total(0.75)]])),
    ).toEqual(usd(0.75));
  });

  it('looks past a run that reported no cost', async () => {
    const chatId = randomUUID();

    await recordedOf(await runOf(chatId, [[total(0.5)]]));
    await recordedOf(await runOf(chatId, [[]]));

    expect(await recordedOf(await runOf(chatId, [[total(0.75)]]))).toEqual(
      usd(0.25),
    );
  });

  it('counts the cost of a run whose usage is unknown with the next run', async () => {
    const chatId = randomUUID();

    await recordedOf(await runOf(chatId, [[total(0.5)]]));
    await recordedOf(await runOf(chatId, [[total(0.75), total('free')]]));

    expect(await recordedOf(await runOf(chatId, [[total(1)]]))).toEqual(
      usd(0.5),
    );
  });

  it('counts the cost of a run that ended without naming one with the next run', async () => {
    const chatId = randomUUID();

    await recordedOf(await runOf(chatId, [[total(0.5)]]));
    expect(
      await recordedOf(await runOf(chatId, [[total(0.75), unsaid]])),
    ).toEqual({ cost: null, spent: { costs: [], unpriced: 1 } });

    expect(await recordedOf(await runOf(chatId, [[total(1)]]))).toEqual(
      usd(0.5),
    );
  });

  it('does not count a guessed cost of an earlier run', async () => {
    const chatId = randomUUID();

    expect(await recordedOf(await runOf(chatId, [[guessed(0.5)]]))).toEqual({
      cost: null,
      spent: { costs: [], unpriced: 1 },
    });
    expect(await recordedOf(await runOf(chatId, [[total(0.75)]]))).toEqual(
      usd(0.25),
    );
  });

  it('records an earlier run first where that is still due', async () => {
    const chatId = randomUUID();
    const first = await runOf(chatId, [[total(0.5)]]);
    const second = await runOf(chatId, [[total(0.75)]]);
    const third = await runOf(chatId, [[total(1.75)]]);

    expect(await recordedOf(third)).toEqual(usd(1));
    expect(await keptOf(first)).toEqual(usd(0.5));
    expect(await keptOf(second)).toEqual(usd(0.25));
    expect(await recordedOf(first)).toEqual(usd(0.5));
  });

  it('is recorded in the transaction of its delivery, also where an earlier run fails after a write', async () => {
    const chatId = randomUUID();
    // Postgres stores no such character, so it refuses the total after the usage was written.
    const refused = await runOf(chatId, [[total(0.5, 'session\u0000')]]);
    const next = await runOf(chatId, [[total(0.75)]]);

    await context.inTransaction(() => recording.recordUsageOf(next));

    expect(await keptOf(next)).toEqual(usd(0.75));
    expect(await keptOf(refused)).toBeUndefined();
  });

  it('is nothing where the total stayed the same, also after rounding', async () => {
    const chatId = randomUUID();

    await recordedOf(await runOf(chatId, [[total(0.7999999999999999)]]));

    expect(
      await recordedOf(await runOf(chatId, [[total(0.7999999999999999)]])),
    ).toEqual(usd(0));
  });

  it('keeps chats apart that are read together', async () => {
    const [one, other] = [randomUUID(), randomUUID()];

    await recordedOf(await runOf(one, [[total(0.5)]]));
    await recordedOf(await runOf(other, [[total(2)]]));
    const working = [
      await runOf(one, [[total(0.75)]], false),
      await runOf(other, [[total(3)]], false),
    ];
    const read = await runJournalsOver(db).ofRuns(working);

    expect(
      working.map(
        ({ value }) =>
          read.find((each) => each.runId === value)?.spent?.cost?.amount,
      ),
    ).toEqual([0.25, 1]);
  });

  it('shows the same cost while the run works, and in its trail', async () => {
    const chatId = randomUUID();

    await recordedOf(await runOf(chatId, [[total(0.5)]]));
    const working = await runOf(chatId, [[total(0.75)]], false);
    const journals = runJournalsOver(db);
    const [read] = await journals.ofRuns([working]);
    const trail = await journals.trailOf(working, 1);

    expect(read.spent?.cost).toEqual(Money.of(0.25, 'USD'));
    expect(read.runSpend).toMatchObject({
      known: true,
      totalCost: Money.of(0.25, 'USD'),
    });
    expect(trail).toMatchObject({
      kind: 'read',
      trail: { spending: [{ cost: { amount: 0.25, currency: 'USD' } }] },
    });
  });

  it('stays the same for an earlier run once later runs were recorded', async () => {
    const chatId = randomUUID();

    await recordedOf(await runOf(chatId, [[total(0.5)]]));
    const second = await runOf(chatId, [[total(0.75)]]);
    await recordedOf(second);
    await recordedOf(await runOf(chatId, [[total(1.75)]]));

    const [read] = await runJournalsOver(db).ofRuns([second]);

    expect(read.spent?.cost).toEqual(Money.of(0.25, 'USD'));
  });
});

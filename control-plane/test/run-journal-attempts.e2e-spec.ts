import { randomUUID } from 'node:crypto';

import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { SystemClock } from '@platform/time/system-clock';
import type { RunStreamPort } from '@runs/application/ports/run-stream.port';
import type { MeasuredRunUsageFacts } from '@runs/application/ports/run-usage-reader.port';
import { BriefingMarks } from '@runs/application/services/briefing-marks.service';
import { PauseMarks } from '@runs/application/services/pause-marks.service';
import { RecordedRunUsage } from '@runs/domain/entities/recorded-run-usage.entity';
import { RunBriefed } from '@runs/domain/events/run-briefed.event';
import { RunPaused } from '@runs/domain/events/run-paused.event';
import { RunUsageRecorded } from '@runs/domain/events/run-usage-recorded.event';
import { RunAttempt } from '@runs/domain/value-objects/run-attempt.vo';
import { BriefingSection } from '@runs/domain/value-objects/run-briefing.vo';
import { RunRequester } from '@runs/domain/value-objects/run-requester.vo';
import { DrizzleRunJournal } from '@runs/infrastructure/persistence/drizzle/ledgers/run-journal.ledger';
import { DrizzleRunUsages } from '@runs/infrastructure/persistence/drizzle/ledgers/run-usages.ledger';
import { DrizzleRunJournalEntryReader } from '@runs/infrastructure/persistence/drizzle/readers/run-journal-entry.reader';
import { DrizzleRunJournals } from '@runs/infrastructure/persistence/drizzle/readers/run-journals';
import { DrizzleRunUsagesReader } from '@runs/infrastructure/persistence/drizzle/readers/run-usages.reader';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';
import { insertRuns, noteEndedRunsOf } from './support/ended-runs';
import { connected, entryOf, said, turnEnded } from './support/harness-events';
import { requestedByChat } from './support/runs';
import * as schema from './support/schema';

let database: TestDatabase;
let db: DrizzleDatabase;
let journal: DrizzleRunJournal;
let events: DrizzleRunJournalEntryReader;
let runUsages: DrizzleRunUsages;
let usageFacts: DrizzleRunUsagesReader;
const usageRecorded: DomainEvent[] = [];

const recordUsage = (runId: RunId) =>
  runUsages.record(runId, (read) =>
    RecordedRunUsage.of({
      run: read.run,
      readings: read.readings,
      skillHomes: ['.claude/skills'],
    }),
  );

beforeAll(async () => {
  database = await openDatabase('run_journal_attempts');
  db = database.db;
  const context = new DrizzleContext(db);
  journal = new DrizzleRunJournal(context, new SystemClock());
  events = new DrizzleRunJournalEntryReader(db);
  runUsages = new DrizzleRunUsages(context, {
    dispatch: async (events) => {
      usageRecorded.push(...events);
    },
  });
  usageFacts = new DrizzleRunUsagesReader(context);
}, 60_000);

afterAll(async () => {
  await database.close();
});

const hooks = (...messages: string[]) =>
  messages.map((message, index) => ({
    seq: index + 1,
    type: 'step.ended',
    at: new Date(Date.UTC(2026, 8, 17, 9, 0, index)),
    message,
  }));

const chatRun = async () => {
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
  await insertRuns(db, {
    id: runId,
    workspaceId: 'ws_1',
    harness: 'dev',
    ...requestedByChat(chatId),
    state: 'claimed',
    spec: {},
  });

  return { chatId: ChatId.of(chatId), runId: RunId.of(runId) };
};

const requeued = async (runId: RunId, attempt: number) => {
  await db
    .update(schema.run)
    .set({ attempt, state: 'claimed', endedAt: null })
    .where(eq(schema.run.id, runId.value));
};

const finished = async (runId: RunId) => {
  await db
    .update(schema.run)
    .set({ state: 'completed', endedAt: new Date() })
    .where(eq(schema.run.id, runId.value));
  await noteEndedRunsOf(db, [runId.value]);
};

const measuredUsageOf = async (
  runId: RunId,
): Promise<MeasuredRunUsageFacts | null> => {
  const usage = (await usageFacts.forRuns([runId])).get(runId.value);

  return usage?.known ? usage : null;
};

describe('journalling a run that was tried again', () => {
  it('stores every attempt, even where their entries share a place', async () => {
    const { runId } = await chatRun();

    await journal.append(RunAttempt.of(runId, 1), hooks('one-a', 'one-b'));
    await requeued(runId, 2);
    await journal.append(RunAttempt.of(runId, 2), hooks('two-a'));
    await journal.append(RunAttempt.of(runId, 2), hooks('again'));

    const stored = await db
      .select({
        attempt: schema.runJournalEntry.attempt,
        seq: schema.runJournalEntry.seq,
        message: schema.runJournalEntry.message,
      })
      .from(schema.runJournalEntry)
      .where(eq(schema.runJournalEntry.runId, runId.value))
      .orderBy(schema.runJournalEntry.attempt, schema.runJournalEntry.seq);

    expect(stored).toEqual([
      { attempt: 1, seq: 1, message: 'one-a' },
      { attempt: 1, seq: 2, message: 'one-b' },
      { attempt: 2, seq: 1, message: 'two-a' },
    ]);
  });

  it('replays the stream from the attempt requested', async () => {
    const { runId } = await chatRun();

    await journal.append(RunAttempt.of(runId, 1), hooks('one-a', 'one-b'));
    await requeued(runId, 2);
    await journal.append(RunAttempt.of(runId, 2), hooks('two-a'));

    const backlog = await events.entriesSince(runId, 2, 0, 50);

    expect(backlog.map((each) => [each.attempt, each.message])).toEqual([
      [2, 'two-a'],
    ]);
  });

  it('reads the journal of the attempt the run is on', async () => {
    const { runId } = await chatRun();

    await journal.append(RunAttempt.of(runId, 1), hooks('one-a', 'one-b'));
    await requeued(runId, 2);
    await journal.append(RunAttempt.of(runId, 2), hooks('two-a'));

    const [read, ...more] = await new DrizzleRunJournals(db).ofRuns([runId]);

    expect(more).toEqual([]);
    expect(read.attempt).toBe(2);
    expect(read.steps.map((step) => step.text)).toEqual(['two-a']);
  });

  it('records the usage of the attempt that finished, and again when a later one does', async () => {
    const { runId } = await chatRun();

    await journal.append(RunAttempt.of(runId, 1), hooks('one-a', 'one-b'));
    await finished(runId);
    await recordUsage(runId);

    expect((await measuredUsageOf(runId))?.steps).toBe(2);

    const raised = usageRecorded.length;
    await recordUsage(runId);
    expect(usageRecorded.length).toBe(raised);

    await requeued(runId, 2);
    await journal.append(RunAttempt.of(runId, 2), hooks('two-a'));
    await finished(runId);
    await recordUsage(runId);

    expect((await measuredUsageOf(runId))?.steps).toBe(1);
  });
});

describe('recording the usage of a run whose journal holds usage it cannot read', () => {
  const unknownUsageOf = async (runId: RunId) =>
    (await usageFacts.forRuns([runId])).get(runId.value);

  it('records the usage as unknown where a tool’s report of its model use has a field renamed', async () => {
    const { runId } = await chatRun();
    const attempt = RunAttempt.of(runId, 1);

    await journal.append(attempt, hooks('one'));
    const call = {
      attempt: 1,
      tool: 'clairic.extract',
      integration: 'clairic',
      hook: null,
      model: 'clairic-1',
      inputTokens: 100,
      outputTokens: 20,
      cost: { amount: 0.25, currency: 'USD' },
    };
    const { inputTokens, ...rest } = call;

    await journal.appendControlPlaneEntry(
      attempt,
      {
        type: 'tool.metered',
        at: new Date(Date.UTC(2026, 8, 17, 9, 0, 2)),
        call,
      },
      'call_renamed',
    );
    await db
      .update(schema.runJournalEntry)
      .set({
        data: Buffer.from(
          JSON.stringify({ ...rest, input_tokens: inputTokens }),
          'utf8',
        ).toString('base64'),
      })
      .where(
        and(
          eq(schema.runJournalEntry.runId, runId.value),
          eq(schema.runJournalEntry.type, 'tool.metered'),
        ),
      );
    await finished(runId);
    await recordUsage(runId);

    expect(await unknownUsageOf(runId)).toEqual({
      known: false,
      reason: 'usage-entry-unreadable',
    });
  });

  it('records the usage as unknown where the harness reported a cost that is not a cost', async () => {
    const { runId } = await chatRun();

    await journal.append(RunAttempt.of(runId, 1), [
      entryOf(1, new Date(Date.UTC(2026, 8, 17, 9, 0, 0)), connected()),
      entryOf(2, new Date(Date.UTC(2026, 8, 17, 9, 0, 3)), {
        type: 'context.changed',
        data: {
          session: 'session_1',
          used: 100,
          size: 200_000,
          cost: { amount: -0.5, currency: 'USD' },
        },
      }),
    ]);
    await finished(runId);
    await recordUsage(runId);

    expect(await unknownUsageOf(runId)).toEqual({
      known: false,
      reason: 'usage-entry-unreadable',
    });
  });
});

describe('metering a tool call while the run’s usage is recorded', () => {
  const metered = (attempt: RunAttempt, occurrence: string) =>
    runUsages.beforeUsageRecorded(attempt.runId, () =>
      journal.appendControlPlaneEntry(
        attempt,
        {
          type: 'tool.metered',
          at: new Date(Date.UTC(2026, 8, 17, 9, 0, 9)),
          call: {
            attempt: 1,
            tool: 'clairic.extract',
            integration: 'clairic',
            hook: null,
            model: 'clairic-1',
            inputTokens: 100,
            outputTokens: 20,
            cost: { amount: 0.25, currency: 'USD' },
          },
        },
        occurrence,
      ),
    );

  it('puts the call in the run’s spend or past it, never in both or neither', async () => {
    const outcomes = await Promise.all(
      Array.from({ length: 8 }, async (_, each) => {
        const { runId } = await chatRun();
        const attempt = RunAttempt.of(runId, 1);

        await journal.append(attempt, hooks('one-a'));
        await finished(runId);
        const [call] = await Promise.all([
          metered(attempt, `call_${each}`),
          recordUsage(runId),
        ]);
        const journalled = await db
          .select({ seq: schema.runJournalEntry.seq })
          .from(schema.runJournalEntry)
          .where(
            and(
              eq(schema.runJournalEntry.runId, runId.value),
              eq(schema.runJournalEntry.type, 'tool.metered'),
            ),
          );
        const spent = await measuredUsageOf(runId);

        return {
          recorded: call.recorded,
          journalled: journalled.length,
          metered: spent?.meteredCost?.amount ?? null,
        };
      }),
    );

    for (const outcome of outcomes) {
      expect(outcome).toEqual(
        outcome.recorded
          ? { recorded: true, journalled: 0, metered: null }
          : { recorded: false, journalled: 1, metered: 0.25 },
      );
    }
  });

  it('keeps a call that comes after the usage out of the journal', async () => {
    const { runId } = await chatRun();
    const attempt = RunAttempt.of(runId, 1);

    await finished(runId);
    await recordUsage(runId);

    expect(await metered(attempt, 'call_late')).toEqual({ recorded: true });
    const journalled = await db
      .select({ seq: schema.runJournalEntry.seq })
      .from(schema.runJournalEntry)
      .where(eq(schema.runJournalEntry.runId, runId.value));
    expect(journalled).toEqual([]);
  });
});

describe('marking a run from an event delivered twice', () => {
  const record = { id: 'evt_twice', recordedAt: new Date() };
  const entriesOf = (runId: RunId) =>
    db
      .select({ type: schema.runJournalEntry.type })
      .from(schema.runJournalEntry)
      .where(eq(schema.runJournalEntry.runId, runId.value));

  it('journals a pause once', async () => {
    const { runId } = await chatRun();
    const paused = new RunPaused(
      runId,
      WorkspaceId.of('ws_1'),
      RunAttempt.of(runId, 1),
      new Date(Date.UTC(2026, 8, 17, 9, 0, 5)),
      false,
    );
    const marks = new PauseMarks(journal);

    await marks.onRunPaused(paused, record);
    await marks.onRunPaused(paused, record);

    expect(await entriesOf(runId)).toEqual([{ type: 'run.paused' }]);
  });

  it('journals and streams each brief once', async () => {
    const { runId } = await chatRun();
    const briefed = new RunBriefed(
      runId,
      WorkspaceId.of('ws_1'),
      RunRequester.of({
        owner: 'work',
        kind: 'chat',
        id: 'chat_1',
        team: null,
      }),
      RunAttempt.of(runId, 1),
      new Date(Date.UTC(2026, 8, 17, 9, 0, 5)),
      [BriefingSection.of('failing-test', 'api.spec.ts fails')],
      ['audit'],
    );
    const streamed: unknown[] = [];
    const marks = new BriefingMarks(
      journal,
      partial<RunStreamPort>({
        publish: (_, entries) => {
          streamed.push(...entries);
        },
      }),
    );

    await marks.onRunBriefed(briefed, record);
    await marks.onRunBriefed(briefed, record);

    expect(await entriesOf(runId)).toEqual(
      expect.arrayContaining([
        { type: 'hook.unbriefed' },
        { type: 'hook.briefed' },
      ]),
    );
    expect(await entriesOf(runId)).toHaveLength(2);
    expect(streamed).toHaveLength(2);
  });
});

describe('recording the usage of a run that paused for a person', () => {
  const messages = (first: number, second: number) => {
    const at = (each: number) => new Date(Date.UTC(2026, 8, 17, 9, 0, each));

    return [
      entryOf(1, at(first), connected()),
      entryOf(2, at(first), said(`message at ${first}`)),
      entryOf(3, at(second), said(`message at ${second}`)),
    ];
  };

  it('counts every attempt it stored, and none of the time it waited', async () => {
    const { runId } = await chatRun();

    await journal.append(RunAttempt.of(runId, 1), messages(0, 4));
    await journal.appendControlPlaneEntry(
      RunAttempt.of(runId, 1),
      {
        type: 'run.paused',
        at: new Date(Date.UTC(2026, 8, 17, 9, 0, 5)),
        resumesAtOnce: false,
      },
      'evt_paused',
    );
    await db
      .update(schema.run)
      .set({
        attempt: 2,
        suspendedAttempts: [1],
        state: 'claimed',
        endedAt: null,
      })
      .where(eq(schema.run.id, runId.value));
    await journal.append(RunAttempt.of(runId, 2), messages(50, 53));
    await finished(runId);
    await recordUsage(runId);

    const recordedUsage = await measuredUsageOf(runId);

    expect(recordedUsage?.steps).toBe(2);
    expect(recordedUsage?.ms).toBe(7_000);
  });
});

describe('recording the tokens a run used', () => {
  const turned = (usage: Record<string, number>) => {
    const at = new Date(Date.UTC(2026, 8, 17, 9, 0, 1));

    return [entryOf(1, at, connected()), entryOf(2, at, turnEnded(usage))];
  };

  it('adds up the turns of every attempt it stored, count by count', async () => {
    const { runId } = await chatRun();

    await journal.append(
      RunAttempt.of(runId, 1),
      turned({ input: 10, output: 20, cacheRead: 3_000, cacheWrite: 400 }),
    );
    await db
      .update(schema.run)
      .set({
        attempt: 2,
        suspendedAttempts: [1],
        state: 'claimed',
        endedAt: null,
      })
      .where(eq(schema.run.id, runId.value));
    await journal.append(
      RunAttempt.of(runId, 2),
      turned({ input: 5, output: 7, cacheRead: 2_000, cacheWrite: 0 }),
    );
    await finished(runId);
    await recordUsage(runId);

    const recordedUsage = await measuredUsageOf(runId);

    expect(recordedUsage?.tokens).toMatchObject({
      input: 15,
      output: 27,
      cacheRead: 5_000,
      cacheWrite: 400,
    });
  });

  it('stores what the harness never reported as unknown, not zero', async () => {
    const { runId } = await chatRun();

    await journal.append(
      RunAttempt.of(runId, 1),
      turned({ input: 10, output: 20 }),
    );
    await finished(runId);
    await recordUsage(runId);

    const [stored] = await db
      .select({
        inputTokens: schema.runUsage.inputTokens,
        outputTokens: schema.runUsage.outputTokens,
        cacheReadTokens: schema.runUsage.cacheReadTokens,
        cacheWriteTokens: schema.runUsage.cacheWriteTokens,
      })
      .from(schema.runUsage)
      .where(eq(schema.runUsage.runId, runId.value));

    expect(stored).toEqual({
      inputTokens: 10,
      outputTokens: 20,
      cacheReadTokens: null,
      cacheWriteTokens: null,
    });
  });
});

describe('keeping what a run spent', () => {
  const sessionSpent = (
    seq: number,
    session: string,
    cost: { amount: number; currency: string } | null,
  ) =>
    entryOf(seq, new Date(Date.UTC(2026, 8, 17, 9, 0, seq)), {
      type: 'context.changed',
      data: {
        session,
        used: 1_000,
        size: 200_000,
        ...(cost ? { cost } : {}),
      },
    });

  const twoSessionsAndEuros = [
    entryOf(1, new Date(Date.UTC(2026, 8, 17, 9, 0, 0)), connected()),
    sessionSpent(2, 'session_1', { amount: 0.5, currency: 'USD' }),
    sessionSpent(3, 'session_2', null),
    sessionSpent(4, 'session_3', { amount: 0.2, currency: 'EUR' }),
  ];

  const SPENT = {
    costs: [
      { amount: 0.5, currency: 'USD' },
      { amount: 0.2, currency: 'EUR' },
    ],
    unpricedCalls: 1,
  };

  it('keeps every currency and every unpriced session, as the usage it raised counts them', async () => {
    const { runId } = await chatRun();

    await journal.append(RunAttempt.of(runId, 1), twoSessionsAndEuros);
    await finished(runId);
    await recordUsage(runId);

    const raised = usageRecorded[usageRecorded.length - 1];

    expect(raised).toBeInstanceOf(RunUsageRecorded);
    expect(
      raised instanceof RunUsageRecorded &&
        raised.usage.known && {
          costs: raised.usage.spentCosts.map((each) => ({
            amount: each.amount,
            currency: each.currency,
          })),
          unpricedCalls: raised.usage.unpricedCalls,
        },
    ).toEqual(SPENT);
    expect((await measuredUsageOf(runId))?.spent).toEqual(SPENT);
  });

  const announced = async (runId: RunId) => {
    const at = usageRecorded.length;
    const found = await runUsages.announce(runId, ({ run, usage }) =>
      RecordedRunUsage.rehydrate(run, usage),
    );
    const raised = usageRecorded.slice(at);

    return {
      found,
      spent: raised.flatMap((each) =>
        each instanceof RunUsageRecorded && each.usage.known
          ? [
              {
                costs: each.usage.spentCosts.map((cost) => ({
                  amount: cost.amount,
                  currency: cost.currency,
                })),
                unpricedCalls: each.usage.unpricedCalls,
              },
            ]
          : [],
      ),
    };
  };

  it('announces the usage a run recorded again, spending what its harness reported where it was recorded before tools were metered', async () => {
    const { runId } = await chatRun();

    await journal.append(RunAttempt.of(runId, 1), twoSessionsAndEuros);
    await finished(runId);
    await recordUsage(runId);

    expect(await announced(runId)).toEqual({ found: true, spent: [SPENT] });

    await db
      .update(schema.runUsage)
      .set({
        spent: null,
        harnessCost: 0.7,
        harnessCurrency: 'USD',
        inputTokens: 100,
      })
      .where(eq(schema.runUsage.runId, runId.value));

    const harnessSpent = {
      costs: [{ amount: 0.7, currency: 'USD' }],
      unpricedCalls: 0,
    };

    expect((await announced(runId)).spent).toEqual([harnessSpent]);
    expect((await measuredUsageOf(runId))?.spent).toEqual(harnessSpent);

    await db
      .update(schema.runUsage)
      .set({ harnessCost: null, harnessCurrency: null })
      .where(eq(schema.runUsage.runId, runId.value));

    expect((await announced(runId)).spent).toEqual([
      { costs: [], unpricedCalls: 1 },
    ]);
    expect(await announced(RunId.of(randomUUID()))).toEqual({
      found: false,
      spent: [],
    });
  });
});

describe('journalling what happened around a run', () => {
  const controlPlaneEntry = (hook: string, second: number) => {
    const at = new Date(Date.UTC(2026, 8, 17, 9, 0, second));

    return {
      type: 'hook.called' as const,
      at,
      call: {
        attempt: 1,
        hook,
        step: 'check',
        kind: 'call' as const,
        target: 'ci',
        request: null,
        response: null,
        status: 200,
        failed: false,
        startedAt: at,
        ms: 0,
        note: null,
      },
    };
  };
  const shown = (hook: string) => `Hook ${hook} · check → ci`;

  it('gives each entry its own place below the runner’s, however many arrive at once', async () => {
    const { runId } = await chatRun();
    const attempt = RunAttempt.of(runId, 1);

    await journal.append(attempt, [
      { seq: -1, type: 'provision.failed', at: new Date(), message: 'x' },
    ]);
    const placed = await Promise.all(
      Array.from({ length: 40 }, (_, each) =>
        journal.appendControlPlaneEntry(
          attempt,
          controlPlaneEntry(`hook-${each}`, each),
          `call_${each}`,
        ),
      ),
    );

    const seqs = placed.map((each) => each.seq);
    expect(new Set(seqs).size).toBe(40);
    expect(Math.max(...seqs)).toBe(-1_000_000);
    expect(Math.min(...seqs)).toBe(-1_000_039);

    const stored = await db
      .select({ seq: schema.runJournalEntry.seq })
      .from(schema.runJournalEntry)
      .where(eq(schema.runJournalEntry.runId, runId.value));
    expect(stored).toHaveLength(41);
  });

  it('keeps one entry when the same occurrence is written again', async () => {
    const { runId } = await chatRun();
    const attempt = RunAttempt.of(runId, 1);
    const briefed = {
      type: 'hook.briefed' as const,
      at: new Date(Date.UTC(2026, 8, 17, 9, 0, 1)),
      hook: 'failing-test',
      text: 'The failing test is api.spec.ts',
    };

    const [first, again] = await Promise.all([
      journal.appendControlPlaneEntry(attempt, briefed, 'evt_1/failing-test'),
      journal.appendControlPlaneEntry(attempt, briefed, 'evt_1/failing-test'),
    ]);

    expect(again.seq).toBe(first.seq);
    const stored = await db
      .select({ seq: schema.runJournalEntry.seq })
      .from(schema.runJournalEntry)
      .where(eq(schema.runJournalEntry.runId, runId.value));
    expect(stored).toHaveLength(1);
  });

  it('keeps two metered calls that used the same model and tokens', async () => {
    const { runId } = await chatRun();
    const attempt = RunAttempt.of(runId, 1);
    const metered = {
      type: 'tool.metered' as const,
      at: new Date(Date.UTC(2026, 8, 17, 9, 0, 1)),
      call: {
        attempt: 1,
        tool: 'clairic.extract',
        integration: 'clairic',
        hook: null,
        model: 'clairic-1',
        inputTokens: 100,
        outputTokens: 20,
        cost: { amount: 0.0009, currency: 'USD' },
      },
    };

    const first = await journal.appendControlPlaneEntry(
      attempt,
      metered,
      'call_1',
    );
    const second = await journal.appendControlPlaneEntry(
      attempt,
      metered,
      'call_2',
    );

    expect(second.seq).not.toBe(first.seq);
    const stored = await db
      .select({ data: schema.runJournalEntry.data })
      .from(schema.runJournalEntry)
      .where(eq(schema.runJournalEntry.runId, runId.value));
    expect(stored).toEqual([{ data: first.data }, { data: first.data }]);
  });

  it('replays what was set aside whatever the cursor, in time among the runner’s entries', async () => {
    const { runId } = await chatRun();
    const attempt = RunAttempt.of(runId, 1);

    await journal.append(attempt, hooks('one', 'two', 'three'));
    await journal.appendControlPlaneEntry(
      attempt,
      controlPlaneEntry('between', 1),
      'call_between',
    );

    const all = await events.entriesSince(runId, 1, 0, 50);
    expect(all.map((each) => each.message)).toEqual([
      'one',
      'two',
      shown('between'),
      'three',
    ]);

    const later = await events.entriesSince(runId, 1, 3, 50);
    expect(later.map((each) => [each.seq, each.message])).toEqual([
      [-1_000_000, shown('between')],
    ]);
  });

  it('replays the newest of what was set aside on a long run', async () => {
    const { runId } = await chatRun();
    await db.insert(schema.runJournalEntry).values(
      Array.from({ length: 205 }, (_, each) => ({
        runId: runId.value,
        attempt: 1,
        seq: -1_000_000 - each,
        type: 'hook.called',
        at: new Date(Date.UTC(2026, 8, 17, 9, 0, 0, each)),
        message: `hook-${each}`,
      })),
    );

    const replayed = await events.entriesSince(runId, 1, 0, 50);

    expect(replayed).toHaveLength(200);
    expect(replayed[0]?.message).toBe('hook-5');
    expect(replayed[199]?.message).toBe('hook-204');
  });
});

describe('counting the steps of runs', () => {
  const messageAfter = (seq: number) => {
    const at = new Date(Date.UTC(2026, 8, 17, 9, 0, seq));

    return [
      entryOf(seq, at, connected()),
      entryOf(seq + 1, at, said(`message at ${seq}`)),
    ];
  };

  it('counts steps and messages apart, and gives a run without steps no entry', async () => {
    const worked = await chatRun();
    const answered = await chatRun();
    const empty = await chatRun();

    await journal.append(RunAttempt.of(worked.runId, 1), [
      ...hooks('one-a', 'one-b'),
      ...messageAfter(3),
    ]);
    await journal.append(RunAttempt.of(answered.runId, 1), messageAfter(1));

    const counts = await new DrizzleRunJournals(db).countsOf([
      worked.runId,
      answered.runId,
      empty.runId,
    ]);

    expect(counts.get(worked.runId.value)).toEqual({
      stepCount: 2,
      messageCount: 1,
    });
    expect(counts.get(answered.runId.value)).toEqual({
      stepCount: 0,
      messageCount: 1,
    });
    expect(counts.has(empty.runId.value)).toBe(false);
  });
});

describe('telling when the agent last wrote', () => {
  const runnerAhead = new Date('2030-01-01T00:00:00.000Z');
  const minute = (at: number) => new Date(Date.UTC(2026, 10, 18, 9, at));
  const message = (
    id: string,
    role: string,
    text: string,
    session?: string,
  ) => ({
    type: 'message' as const,
    data: {
      id,
      role,
      text,
      ...(nonEmpty(session) ? { session } : {}),
    },
  });

  const received = () => {
    let now = minute(0);
    const clock = {
      now: () => now,
      sleep: async () => undefined,
    } satisfies ClockPort;
    const receiving = new DrizzleRunJournal(new DrizzleContext(db), clock);

    return {
      at: (at: number) => {
        now = minute(at);
        return receiving;
      },
      lastWords: (runId: RunId) =>
        new DrizzleRunJournals(db).lastWordsReceivedAt(runId),
    };
  };

  it('is when the server got the agent’s newest words, by its own clock, not the runner’s', async () => {
    const { runId } = await chatRun();
    const journal = received();

    await journal
      .at(1)
      .append(RunAttempt.of(runId, 1), [
        entryOf(1, runnerAhead, connected()),
        entryOf(2, runnerAhead, said('Looking.', 'm1')),
      ]);
    await journal
      .at(2)
      .append(RunAttempt.of(runId, 1), [
        entryOf(3, runnerAhead, said('Which queue?', 'm2')),
      ]);

    expect(await journal.lastWords(runId)).toEqual(minute(2));
  });

  it('skips the person’s words, thoughts, what a subagent said and an emptied message', async () => {
    const { runId } = await chatRun();
    const journal = received();

    await journal
      .at(1)
      .append(RunAttempt.of(runId, 1), [
        entryOf(1, runnerAhead, connected()),
        entryOf(2, runnerAhead, said('Which queue?')),
      ]);
    await journal.at(2).append(RunAttempt.of(runId, 1), [
      entryOf(3, runnerAhead, message('u1', 'user', 'The slow one.')),
      entryOf(4, runnerAhead, message('t1', 'thought', 'Checking.')),
      entryOf(5, runnerAhead, {
        type: 'child.changed',
        data: { child: 'child_session', title: 'Search the queues' },
      }),
      entryOf(6, runnerAhead, {
        type: 'message',
        data: { id: 'e1', role: 'agent', text: '', replace: true },
      }),
      entryOf(
        7,
        runnerAhead,
        message('s1', 'agent', 'Found three.', 'child_session'),
      ),
    ]);

    expect(await journal.lastWords(runId)).toEqual(minute(1));
  });

  it('leaves out an attempt the run no longer keeps', async () => {
    const { runId } = await chatRun();
    const journal = received();

    await journal
      .at(1)
      .append(RunAttempt.of(runId, 1), [
        entryOf(1, runnerAhead, connected()),
        entryOf(2, runnerAhead, said('First try.')),
      ]);
    await requeued(runId, 2);
    await journal
      .at(2)
      .append(RunAttempt.of(runId, 2), [
        entryOf(1, runnerAhead, connected()),
        entryOf(2, runnerAhead, said('Second try.')),
      ]);
    await journal
      .at(3)
      .append(RunAttempt.of(runId, 1), [
        entryOf(3, runnerAhead, said('Late from the first try.', 'm9')),
      ]);

    expect(await journal.lastWords(runId)).toEqual(minute(2));
  });

  it('knows no time when the agent wrote nothing', async () => {
    const { runId } = await chatRun();

    await received().at(1).append(RunAttempt.of(runId, 1), hooks('started'));

    expect(await received().lastWords(runId)).toBeNull();
  });
});

describe('telling when a run’s working copy was ready', () => {
  const runnerAt = (minute: number) =>
    new Date(Date.UTC(2026, 11, 10, 9, minute));
  const ready = (seq: number, minute: number) =>
    entryOf(seq, runnerAt(minute), {
      type: 'working-copy.ready',
      data: { message: '/workspace' },
    });
  const startedFrom = async (runId: RunId, attempt: number) => {
    await db
      .update(schema.run)
      .set({ startedFromAttempt: attempt })
      .where(eq(schema.run.id, runId.value));
  };
  const readyAt = (runId: RunId) =>
    new DrizzleRunJournals(db).workingCopyReadyAt(runId);

  it('is the runner’s time on the attempt the run started from, not a later one', async () => {
    const { runId } = await chatRun();

    await journal.append(RunAttempt.of(runId, 1), [ready(1, 1), ready(2, 5)]);
    await requeued(runId, 2);
    await journal.append(RunAttempt.of(runId, 2), [ready(1, 9)]);
    await startedFrom(runId, 1);

    expect(await readyAt(runId)).toEqual(runnerAt(1));
  });

  it('knows no time for a run with no attempt it started from', async () => {
    const { runId } = await chatRun();

    await journal.append(RunAttempt.of(runId, 1), [ready(1, 1)]);

    expect(await readyAt(runId)).toBeNull();
  });

  it('knows no time when the attempt it started from journalled no ready working copy', async () => {
    const { runId } = await chatRun();

    await journal.append(RunAttempt.of(runId, 1), hooks('started'));
    await startedFrom(runId, 1);

    expect(await readyAt(runId)).toBeNull();
  });
});

import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import { CommandBus } from '@nestjs/cqrs';
import { EventDelivery } from '@platform/events/event-delivery';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import type { ReplayRunEnded } from '@replays/application/services/record-replay-run-ending.service';
import { RecordReplayRunEnding } from '@replays/application/services/record-replay-run-ending.service';
import {
  aReplay,
  endOf,
  FINGERPRINT,
  measuresOf,
  premeteredMeasuresOf,
} from '@replays/domain/replays.fake-spec';
import { resultOf } from '@replays/domain/services/entry-result';
import { ModelSpent } from '@replays/domain/value-objects/model-spent.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { RunEnd } from '@replays/domain/value-objects/run-end.vo';
import { outcomeFrom } from '@replays/infrastructure/persistence/drizzle/mappers/replay-outcome.mapper';
import { DrizzleReplayRepository } from '@replays/infrastructure/persistence/drizzle/repositories/replay.repository';
import {
  type ReplaysReactions,
  replaysSubscribers,
} from '@replays/presentation/events/replays.subscribers';
import { replayOutcomesRebuildOf } from '@replays/replays.replay-outcomes-rebuild';
import { AnnounceRunUsageCommand } from '@runs/application/commands/run-usage-announcement.commands';
import { RecordRunUsage } from '@runs/application/events/handlers/record-run-usage.handler';
import { RUNS_EVENT_MAPPERS } from '@runs/application/integration-events/runs.event-mappers';
import type { HarnessLaunchPort } from '@runs/application/ports/harness-launch.port';
import { RecordMissingRunUsage } from '@runs/application/services/record-missing-run-usage.service';
import { Run } from '@runs/domain/aggregates/run.aggregate';
import { claimer } from '@runs/domain/aggregates/run.fake-spec';
import { ExitCode } from '@runs/domain/value-objects/exit-code.vo';
import { HandoverReport } from '@runs/domain/value-objects/handover-report.vo';
import { Handover } from '@runs/domain/value-objects/handover.vo';
import { RunExtensions } from '@runs/domain/value-objects/run-extensions.vo';
import { RunOutcome } from '@runs/domain/value-objects/run-outcome.vo';
import { RunPolicy } from '@runs/domain/value-objects/run-policy.vo';
import { RunPriority } from '@runs/domain/value-objects/run-priority.vo';
import { RunRequester } from '@runs/domain/value-objects/run-requester.vo';
import { RunSpec } from '@runs/domain/value-objects/run-spec.vo';
import { RunUsage } from '@runs/domain/value-objects/run-usage.vo';
import {
  RunWorkingCopy,
  WorkingCopyKey,
} from '@runs/domain/value-objects/working-copy-key.vo';
import { DrizzleRunUsages } from '@runs/infrastructure/persistence/drizzle/ledgers/run-usages.ledger';
import { DrizzleRunRepository } from '@runs/infrastructure/persistence/drizzle/repositories/run.repository';
import { anOutboxRecord } from '@shared-kernel/application/ports/domain-event-subscriber.fake-spec';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { firstOf } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { openApp } from './support/app';
import { insertRuns } from './support/ended-runs';
import { silentLogger } from './support/logger';
import { measuredUsageRow } from './support/run-usages';
import { requestedByReplay } from './support/runs';
import * as schema from './support/schema';

const NOW = new Date('2026-10-02T09:00:00.000Z');
const RUNNER = RunnerId.of('runner_1');
const COMMIT = 'a'.repeat(40);

const replayRun = (id = 'run_1') =>
  Run.enqueue({
    id: RunId.of(id),
    workspaceId: WorkspaceId.of('ws_1'),
    harness: HarnessId.of('dev'),
    priority: RunPriority.of(-1),
    now: NOW,
    requester: RunRequester.of({
      owner: 'replays',
      kind: 'replay',
      id,
      team: TeamId.of('team_1'),
    }),
    policy: RunPolicy.of({
      holdsTurn: false,
      gated: false,
      actsBeyondItself: false,
      asks: 'recorded',
      listed: false,
      exclusive: false,
      waitsOutUsageLimits: false,
    }),
    workingCopy: RunWorkingCopy.of({
      key: WorkingCopyKey.of('replays', `replay-${id}`),
      rejoinable: false,
      restores: 'when-continuing',
    }),
    extensions: RunExtensions.of({
      replay: {
        archive: 'archive_1',
        checkouts: [{ path: 'api', commit: COMMIT, repository: 'acme/api' }],
        movesOnAfter: ['build', 'done'],
      },
    }),
    spec: RunSpec.of({
      checkouts: [{ remote: 'spotlight:repository', path: 'api', ref: COMMIT }],
      command: { executable: 'sh', args: [] },
      briefing: 'Fix the queue.',
      handover: { options: ['review'], noteLimit: 0 },
      resume: {},
    }),
  });

const receivedBy = async (
  events: readonly DomainEvent[],
): Promise<ReplayRunEnded> => {
  const received: ReplayRunEnded[] = [];
  const subscribers = replaysSubscribers(
    partial<ReplaysReactions>({
      ending: partial<RecordReplayRunEnding>({
        ended: async (ended: ReplayRunEnded) => {
          received.push(ended);
        },
      }),
    }),
  );
  const published = events.flatMap((event) =>
    RUNS_EVENT_MAPPERS.filter((each) => each.from === event.kind).flatMap(
      (each) => each.map(event, new Date()) ?? [],
    ),
  );

  for (const event of published) {
    for (const subscriber of subscribers) {
      if (subscriber.kinds.includes(event.kind)) {
        await subscriber.handle(event, anOutboxRecord());
      }
    }
  }

  const ended = firstOf(received);

  if (!ended) {
    throw new Error('Replays never received the run end');
  }

  return ended;
};

const scored = (ended: ReplayRunEnded) =>
  resultOf(
    {
      unreplayableReason: null,
      notRun: false,
      end: RunEnd.of({
        result: ended.outcome,
        failure: ended.failure,
        stopped: ended.stopped,
        asked: ended.askedAPerson,
        next: ended.next,
        at: NOW,
      }),
      measures: null,
      checks: null,
      judging: null,
    },
    { checks: false },
  );

describe('how a replay run’s ending becomes its score, from Work’s events to Replays (e2e)', () => {
  it('leaves unscored a replay run no runner finished, after Work used all its attempts', async () => {
    let run = replayRun();
    for (let attempt = 0; attempt < 3; attempt += 1) {
      run = run
        .claim(claimer(RUNNER), NOW)
        .expireLease(new Date(NOW.getTime() + (attempt + 1) * 600_000));
    }

    const ended = await receivedBy(run.pullEvents());

    expect(ended).toMatchObject({
      outcome: 'exhausted',
      failure: 'runner-lost',
    });
    expect(scored(ended)).toMatchObject({
      succeeded: null,
      reasons: [{ code: 'run-failed', detail: 'runner-lost' }],
    });
  });

  it('leaves unscored a replay run that failed before its agent received it', async () => {
    const run = replayRun()
      .claim(claimer(RUNNER), NOW)
      .complete(
        RUNNER,
        RunOutcome.of({
          exitCode: ExitCode.of(-1),
          failed: true,
          setupFailed: true,
        }),
        HandoverReport.none(),
        NOW,
      );

    const ended = await receivedBy(run.pullEvents());

    expect(ended).toMatchObject({ outcome: 'failed', failure: 'unprepared' });
    expect(scored(ended).succeeded).toBeNull();
  });

  it('fails a replay run whose agent failed', async () => {
    const run = replayRun()
      .claim(claimer(RUNNER), NOW)
      .complete(
        RUNNER,
        RunOutcome.of({ exitCode: ExitCode.of(1), failed: true }),
        HandoverReport.none(),
        NOW,
      );

    const ended = await receivedBy(run.pullEvents());

    expect(ended).toMatchObject({ outcome: 'failed', failure: 'exited' });
    expect(scored(ended).succeeded).toBe(false);
  });
});

describe('a replay run’s ending, stored on its replay through Replays (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await openApp();
  });

  afterAll(async () => {
    await app.close();
  });

  let nextSlot = 0;

  const storedAfter = async (end: (run: Run) => Run) => {
    const runId = randomUUID();
    const replayId = randomUUID();
    const replays = app.get(DrizzleReplayRepository);

    await replays.add(
      aReplay({ id: replayId, count: 1 })
        .reserving([nextSlot++], () => RunId.of(runId), NOW)
        .confirm(RunId.of(runId), FINGERPRINT, NOW),
    );

    const ended = end(replayRun(runId).claim(claimer(RUNNER), NOW));
    const subscribers = replaysSubscribers(
      partial<ReplaysReactions>({
        ending: app.get(RecordReplayRunEnding),
      }),
    );
    const published = ended
      .pullEvents()
      .flatMap((event) =>
        RUNS_EVENT_MAPPERS.filter((each) => each.from === event.kind).flatMap(
          (each) => each.map(event, new Date()) ?? [],
        ),
      );

    for (const event of published) {
      for (const subscriber of subscribers) {
        if (subscriber.kinds.includes(event.kind)) {
          await subscriber.handle(event, anOutboxRecord());
        }
      }
    }

    const entry = firstOf(
      (await replays.find(ReplayId.of(replayId)))?.entries ?? [],
    );

    return {
      succeeded: entry?.succeeded,
      reasons: entry?.reasons.map((each) => [each.code, each.detail]),
    };
  };

  it('stores a run whose agent failed as failed', async () => {
    expect(
      await storedAfter((run) =>
        run.complete(
          RUNNER,
          RunOutcome.of({ exitCode: ExitCode.of(1), failed: true }),
          HandoverReport.none(),
          NOW,
        ),
      ),
    ).toEqual({ succeeded: false, reasons: [['run-failed', 'exited']] });
  });

  it('stores a run that asked a person as failed', async () => {
    expect(
      await storedAfter((run) =>
        run.askedAPersonBy(RUNNER).complete(
          RUNNER,
          RunOutcome.of({ exitCode: ExitCode.of(0), failed: false }),
          HandoverReport.of({
            handover: Handover.of({ next: 'build' }),
            session: null,
          }),
          NOW,
        ),
      ),
    ).toEqual({ succeeded: false, reasons: [['asked-a-person', null]] });
  });

  it('leaves a run that handed its work to a person for review to its judge, not as asked', async () => {
    expect(
      await storedAfter((run) =>
        run.complete(
          RUNNER,
          RunOutcome.of({ exitCode: ExitCode.of(0), failed: false }),
          HandoverReport.of({
            handover: Handover.of({ next: 'review' }),
            session: null,
          }),
          NOW,
        ),
      ),
    ).toEqual({ succeeded: null, reasons: [] });
  });

  it('stores a run that failed before its agent received it as unscored', async () => {
    expect(
      await storedAfter((run) =>
        run.complete(
          RUNNER,
          RunOutcome.of({
            exitCode: ExitCode.of(-1),
            failed: true,
            setupFailed: true,
          }),
          HandoverReport.none(),
          NOW,
        ),
      ),
    ).toEqual({ succeeded: null, reasons: [['run-failed', 'unprepared']] });
  });

  it('stores a run whose harness exited at its usage limit as unscored, whatever its agent did (R10-36)', async () => {
    expect(
      await storedAfter((run) =>
        run.complete(
          RUNNER,
          RunOutcome.of({
            exitCode: ExitCode.of(1),
            failed: true,
            usageLimited: true,
            detail:
              "Internal error: You've hit your 5-hour limit · resets 2:50am (UTC)",
          }),
          HandoverReport.none(),
          NOW,
        ),
      ),
    ).toEqual({ succeeded: null, reasons: [['run-failed', 'usage-limited']] });
  });

  it('runs a task again once its run at the usage limit is measured, keeping what that run spent, and lets go of the run (R10-36)', async () => {
    const runId = RunId.of(randomUUID());
    const replayId = ReplayId.of(randomUUID());
    const replays = app.get(DrizzleReplayRepository);

    await replays.add(
      aReplay({ id: replayId.value, count: 1 })
        .reserving([nextSlot++], () => runId, NOW)
        .confirm(runId, FINGERPRINT, NOW),
    );

    const ran = present(await replays.find(replayId));

    await replays.save(
      ran
        .recordRunEnd(runId, endOf('failed', { failure: 'usage-limited' }))
        .measure(runId, measuresOf(0.25), NOW),
    );

    const stored = present(await replays.find(replayId));
    const entry = firstOf(stored.entries);

    expect(entry?.isWaiting).toBe(true);
    expect(entry?.retried.map((each) => each.run.value)).toEqual([runId.value]);
    expect(entry?.dueAt?.getTime()).toBe(
      endOf('failed').at.getTime() + 15 * 60_000,
    );
    expect(stored.spent.amount).toBeCloseTo(0.25);
    expect(await replays.ranAs(runId)).toBeNull();
  });

  it('stores a run no runner finished as unscored, and one that kept running past its time as failed', async () => {
    const losingEveryAttempt =
      (lose: (run: Run, at: Date) => Run) => (run: Run) => {
        let lost = lose(run, NOW);
        for (let attempt = 1; attempt < 3; attempt += 1) {
          lost = lose(lost.claim(claimer(RUNNER), NOW), NOW);
        }
        return lost;
      };
    const later = (at: Date) => new Date(at.getTime() + 3_600_000);

    expect(
      await storedAfter(
        losingEveryAttempt((run, at) => run.expireLease(later(at))),
      ),
    ).toEqual({ succeeded: null, reasons: [['run-failed', 'runner-lost']] });
    expect(
      await storedAfter(
        losingEveryAttempt((run, at) => run.timedOut(RUNNER, at)),
      ),
    ).toEqual({ succeeded: false, reasons: [['run-failed', 'timed-out']] });
  });
});

describe('a replay measured before tools were metered, after the deploy (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await openApp();
  });

  afterAll(async () => {
    await app.close();
  });

  const outcomeRow = async (replayId: ReplayId) =>
    firstOf(
      await app
        .get<DrizzleDatabase>(DRIZZLE)
        .select()
        .from(schema.replayOutcome)
        .where(eq(schema.replayOutcome.replayId, replayId.value)),
    );

  let nextSlot = 900;

  const reserved = (replayId: ReplayId, count: number, unpricedRate = 1) => {
    const runIds = Array.from({ length: count }, () => RunId.of(randomUUID()));
    const queue = [...runIds];
    const replay = runIds.reduce(
      (each, run) => each.confirm(run, FINGERPRINT, NOW),
      aReplay({
        id: replayId.value,
        count,
        ceiling: 2,
        unpricedRate,
      }).reserving(
        Array.from({ length: count }, () => (nextSlot += 1)),
        () => queue.shift() ?? RunId.of(randomUUID()),
        NOW,
      ),
    );

    return { replay, runIds };
  };

  const waitingOnALock = async (): Promise<void> => {
    const db = app.get<DrizzleDatabase>(DRIZZLE);

    for (let tries = 0; tries < 100; tries += 1) {
      const rows = await db.execute<{ waiting: number }>(sql`
        select count(*)::int as waiting from pg_stat_activity
        where wait_event_type = 'Lock' and datname = current_database()
      `);

      if ((firstOf(rows.rows)?.waiting ?? 0) > 0) {
        return;
      }

      await new Promise((resolve) => setTimeout(resolve, 50));
    }

    throw new Error('Nothing waited on a lock');
  };

  it('charges its runs what their harness reported, keeps dispatching under its ceiling, and rebuilds its outcome', async () => {
    const replayId = ReplayId.of(randomUUID());
    const replays = app.get(DrizzleReplayRepository);
    const db = app.get<DrizzleDatabase>(DRIZZLE);
    const { replay, runIds } = reserved(replayId, 3);
    const [first, second, third] = runIds;

    await replays.add(
      replay
        .measure(present(first), premeteredMeasuresOf(0.5), NOW)
        .measure(present(second), premeteredMeasuresOf(0.5), NOW),
    );
    await db.execute(sql`
      update replay_outcome
      set outcome = jsonb_set(
        outcome,
        '{entries}',
        (
          select jsonb_agg(
            case
              when entry -> 'measures' = 'null'::jsonb then entry
              else jsonb_set(
                entry,
                '{measures}',
                jsonb_build_object(
                  'steps', entry -> 'measures' -> 'steps',
                  'ms', entry -> 'measures' -> 'ms',
                  'cost', '{"amount":0.5,"currency":"USD"}'::jsonb
                )
              )
            end
            order by place
          )
          from jsonb_array_elements(outcome -> 'entries')
            with ordinality as entries(entry, place)
        )
      )
      where replay_id = ${replayId.value}
    `);

    const oldRow = await outcomeRow(replayId);

    expect(oldRow && (() => outcomeFrom(oldRow))).toThrow(
      InconsistentStateError,
    );

    const before = await replays.find(replayId);

    expect(
      before?.entries.map((each) => each.measures?.runSpent ?? null),
    ).toEqual([null, null, null]);
    expect(before?.spent.amount).toBeCloseTo(1);
    expect(before?.unpricedRuns).toBe(0);
    expect(before?.charged.amount).toBeCloseTo(1);

    const measured = before?.measure(present(third), measuresOf(0.25), NOW);

    await replays.save(present(measured));

    const live = await replays.find(replayId);

    expect(live?.current).toBe('running');
    expect(live?.charged.amount).toBeCloseTo(1.25);

    const rebuilding = replayOutcomesRebuildOf(app.get(DrizzleContext));

    expect((await rebuilding.ofTeam(replay.teamId.value)).failed).toEqual([]);

    const newRow = await outcomeRow(replayId);
    const read = newRow && outcomeFrom(newRow);

    expect(read?.entries.map((each) => each.measures?.harnessCost)).toEqual([
      Money.of(0.5, 'USD'),
      Money.of(0.5, 'USD'),
      Money.of(0.25, 'USD'),
    ]);
    expect(read?.spend.spent.amount).toBeCloseTo(1.25);
    expect(read?.spend.unpricedCalls).toBe(0);

    await rebuilding.ofTeam(replay.teamId.value);

    expect((await replays.find(replayId))?.version).toBe(live?.version);
    expect((await outcomeRow(replayId))?.outcome).toEqual(newRow?.outcome);
  });

  it('rebuilds the outcome from a replay that changed while it waited, not from the one it read before', async () => {
    const replayId = ReplayId.of(randomUUID());
    const replays = app.get(DrizzleReplayRepository);
    const context = app.get(DrizzleContext);
    const { replay, runIds } = reserved(replayId, 1);

    await replays.add(replay);

    const found = present(await replays.find(replayId));
    let release = (): void => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let saved = (): void => undefined;
    const written = new Promise<void>((resolve) => {
      saved = resolve;
    });
    const live = context.inTransaction(async () => {
      await replays.save(
        found.measure(present(firstOf(runIds)), measuresOf(0.25), NOW),
      );
      saved();
      await gate;
    });

    await written;

    const rebuilt = replayOutcomesRebuildOf(context).ofTeam(
      replay.teamId.value,
    );

    await waitingOnALock();
    release();
    await live;

    expect((await rebuilt).failed).toEqual([]);

    const row = await outcomeRow(replayId);

    expect(
      row && outcomeFrom(row).entries.map((each) => each.measures?.harnessCost),
    ).toEqual([Money.of(0.25, 'USD')]);
  });

  it('measures a run from the usage it recorded before tools were metered, once that usage is announced again, and counts it once however often it is announced', async () => {
    const replayId = ReplayId.of(randomUUID());
    const replays = app.get(DrizzleReplayRepository);
    const db = app.get<DrizzleDatabase>(DRIZZLE);
    const { replay, runIds } = reserved(replayId, 1);
    const run = present(firstOf(runIds));
    const started = new Date();

    await replays.add(replay.recordRunEnd(run, endOf('completed')));
    await app.get(DrizzleRunRepository).add(replayRun(run.value));
    await db.insert(schema.runUsage).values(
      measuredUsageRow({
        runId: run.value,
        attempt: 1,
        steps: 10,
        harnessCost: 0.5,
        harnessCurrency: 'USD',
        inputTokens: 100,
        outputTokens: 50,
      }),
    );

    expect((await replays.find(replayId))?.isInProgress).toBe(true);

    const announced = async () => {
      await app
        .get(CommandBus)
        .execute(new AnnounceRunUsageCommand(started, null, 200));
      await app.get(EventDelivery).drain(5_000);
    };

    await announced();
    await announced();

    const after = await replays.find(replayId);

    expect(after?.occupying).toEqual([]);
    expect(after?.entries[0]?.measures?.runSpent).toEqual(
      ModelSpent.of([Money.of(0.5, 'USD')], 0),
    );
    expect(after?.entries[0]?.measures?.harnessCost).toEqual(
      Money.of(0.5, 'USD'),
    );
    expect(after?.spent.amount).toBeCloseTo(0.5);
    expect(after?.unpricedRuns).toBe(0);
  });
});

describe('a replay run whose usage could not be recorded (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await openApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it(`records the usage as unknown once recording it failed ${RunUsage.RECORDING_ATTEMPTS} times, reports every failure, and finishes the replay`, async () => {
    const runId = randomUUID();
    const replayId = ReplayId.of(randomUUID());
    const replays = app.get(DrizzleReplayRepository);
    const db = app.get<DrizzleDatabase>(DRIZZLE);
    const endedAt = new Date();
    const run = RunId.of(runId);

    await replays.add(
      aReplay({ id: replayId.value, count: 1 })
        .reserving([1_000], () => run, NOW)
        .confirm(run, FINGERPRINT, NOW)
        .recordRunEnd(run, endOf('cancelled')),
    );
    await insertRuns(db, {
      id: runId,
      workspaceId: 'ws_1',
      harness: 'dev',
      ...requestedByReplay(runId, 'team_1'),
      state: 'cancelled',
      endedAt,
      exitCode: -1,
      failure: 'cancelled',
      spec: {
        command: { executable: 'sh', args: [] },
        briefing: 'Fix the queue.',
        handover: { options: ['review'], noteLimit: 0 },
        resume: {},
      },
    });

    const error = vi.fn<LoggerPort['error']>();
    const logger = { ...silentLogger, error };
    const usages = app.get(DrizzleRunUsages);
    const recording = new RecordRunUsage(
      usages,
      partial<HarnessLaunchPort>({
        skillHomes: () => {
          throw new Error('the harness catalog is unavailable');
        },
      }),
      logger,
    );

    for (let look = 1; look <= RunUsage.RECORDING_ATTEMPTS + 1; look += 1) {
      const at = new Date(endedAt.getTime() + look * (RunUsage.DUE_MS + 1));

      await new RecordMissingRunUsage(
        usages,
        recording,
        { now: () => at, sleep: async () => {} },
        logger,
      ).processDue();
    }
    await app.get(EventDelivery).drain(5_000);

    const failures = error.mock.calls.filter(
      ([fields]) => fields.runId === runId,
    );
    const stored = await db
      .select({
        unknownBecause: schema.runUsage.unknownBecause,
        steps: schema.runUsage.steps,
      })
      .from(schema.runUsage)
      .where(eq(schema.runUsage.runId, runId));
    const after = await replays.find(replayId);

    expect(failures).toHaveLength(RunUsage.RECORDING_ATTEMPTS);
    expect(stored).toEqual([
      { unknownBecause: 'recording-failed', steps: null },
    ]);
    expect(after?.current).toBe('finished');
    expect(after?.occupying).toEqual([]);
    expect(after?.entries[0]?.ending).toBe('stopped');
    expect(after?.entries[0]?.measures?.steps).toBeNull();
    expect(after?.unpricedRuns).toBe(1);
  });

  it('records the usage of a run whose stored run cannot be read as unknown without announcing it, keeps the replay waiting, and finishes it once the run is repaired and its usage announced', async () => {
    const runId = randomUUID();
    const replayId = ReplayId.of(randomUUID());
    const replays = app.get(DrizzleReplayRepository);
    const db = app.get<DrizzleDatabase>(DRIZZLE);
    const endedAt = new Date();
    const run = RunId.of(runId);

    await replays.add(
      aReplay({ id: replayId.value, count: 1 })
        .reserving([1_000], () => run, NOW)
        .confirm(run, FINGERPRINT, NOW)
        .recordRunEnd(run, endOf('cancelled')),
    );
    await insertRuns(db, {
      id: runId,
      workspaceId: 'ws_1',
      harness: 'dev',
      ...requestedByReplay(runId, 'team_1'),
      requesterKind: 'Replay Run',
      state: 'cancelled',
      endedAt,
      exitCode: -1,
      failure: 'cancelled',
      spec: {
        command: { executable: 'sh', args: [] },
        briefing: 'Fix the queue.',
        handover: { options: ['review'], noteLimit: 0 },
        resume: {},
      },
    });

    const usages = app.get(DrizzleRunUsages);
    const recording = new RecordRunUsage(
      usages,
      partial<HarnessLaunchPort>({ skillHomes: () => [] }),
      silentLogger,
    );

    for (let look = 1; look <= RunUsage.RECORDING_ATTEMPTS + 1; look += 1) {
      const at = new Date(endedAt.getTime() + look * (RunUsage.DUE_MS + 1));

      await new RecordMissingRunUsage(
        usages,
        recording,
        { now: () => at, sleep: async () => {} },
        silentLogger,
      ).processDue();
    }
    await app.get(EventDelivery).drain(5_000);

    const stored = await db
      .select({
        unknownBecause: schema.runUsage.unknownBecause,
        steps: schema.runUsage.steps,
      })
      .from(schema.runUsage)
      .where(eq(schema.runUsage.runId, runId));
    const announced = () =>
      db
        .select({ kind: schema.eventOutbox.kind })
        .from(schema.eventOutbox)
        .where(
          sql`${schema.eventOutbox.kind} = 'runs.run-usage-recorded.v2' and ${schema.eventOutbox.payload} ->> 'runId' = ${runId}`,
        );

    expect(stored).toEqual([
      { unknownBecause: 'recording-failed', steps: null },
    ]);
    expect(await announced()).toEqual([]);
    expect((await replays.find(replayId))?.isInProgress).toBe(true);

    await db
      .update(schema.run)
      .set({ requesterKind: 'replay' })
      .where(eq(schema.run.id, runId));

    await app
      .get(CommandBus)
      .execute(new AnnounceRunUsageCommand(endedAt, null, 200));
    await app.get(EventDelivery).drain(5_000);

    const after = await replays.find(replayId);

    expect(await announced()).toHaveLength(1);
    expect(after?.current).toBe('finished');
    expect(after?.occupying).toEqual([]);
    expect(after?.entries[0]?.measures?.steps).toBeNull();
    expect(after?.unpricedRuns).toBe(1);
  });
});

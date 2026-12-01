import { randomUUID } from 'node:crypto';

import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { CompleteRunHandler } from '@runs/application/commands/handlers/complete-run.handler';
import { CompleteRunCommand } from '@runs/application/commands/runner.commands';
import type { RunFileSources } from '@runs/application/services/run-file-sources.service';
import { RunEnded } from '@runs/domain/events/run-ended.event';
import { RunHeldForUsageLimit } from '@runs/domain/events/run-held-for-usage-limit.event';
import { DrizzleUsageLimitHolds } from '@runs/infrastructure/persistence/drizzle/ledgers/usage-limit-holds.ledger';
import { DrizzleAwaitingProvision } from '@runs/infrastructure/persistence/drizzle/readers/awaiting-provision.reader';
import { DrizzleRunFactsReader } from '@runs/infrastructure/persistence/drizzle/readers/run-facts.reader';
import { DrizzleRunRepository } from '@runs/infrastructure/persistence/drizzle/repositories/run.repository';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { RunnerOffer } from '@shared-kernel/domain/value-objects/runner-offer.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';
import { requestedBySpec, requestedByTask } from './support/runs';
import * as schema from './support/schema';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const RUNNER = 'runner_holder';
const LIMIT = "Internal error: You've hit your weekly limit · resets 3pm (UTC)";

const SPEC = {
  command: { executable: 'sh', args: [] },
  briefing: 'do the thing',
  handover: { options: [], noteLimit: 0 },
  resume: {},
};

let database: TestDatabase;
let context: DrizzleContext;
let runs: DrizzleRunRepository;
let awaiting: DrizzleAwaitingProvision;
let holds: DrizzleUsageLimitHolds;
let reader: DrizzleRunFactsReader;
const committed: DomainEvent[] = [];

beforeAll(async () => {
  database = await openDatabase('usage_limit_holds');
  context = new DrizzleContext(database.db);
  runs = new DrizzleRunRepository(context, {
    dispatch: async (events) =>
      context.afterCommit(() => committed.push(...events)),
  });
  awaiting = new DrizzleAwaitingProvision(context);
  holds = new DrizzleUsageLimitHolds(context);
  reader = new DrizzleRunFactsReader(context);
}, 60_000);

afterAll(async () => {
  await database.close();
});

const clockAt = (at: Date): ClockPort => ({
  now: () => at,
  sleep: async () => {},
});

// The run rows carry real lease times, so the times here follow the real clock.
const nextThreePm = (after: Date): Date => {
  const today = new Date(
    Date.UTC(
      after.getUTCFullYear(),
      after.getUTCMonth(),
      after.getUTCDate(),
      15,
    ),
  );

  return today > after ? today : new Date(today.getTime() + 24 * HOUR);
};

const inserted = async (
  workspaceId: string,
  state: 'queued' | 'claimed',
  requested = requestedBySpec(randomUUID()),
  harness = 'dev',
): Promise<string> => {
  const id = randomUUID();

  await database.db.insert(schema.run).values({
    id,
    workspaceId,
    harness,
    state,
    ...(state === 'claimed'
      ? {
          claimedBy: RUNNER,
          leaseExpiresAt: new Date(Date.now() + HOUR),
        }
      : {}),
    placement: [],
    ...requested,
    spec: SPEC,
  });

  return id;
};

const claimable = async (workspaceId: string, at: Date): Promise<string[]> =>
  (
    await runs.claimCandidates(
      {
        runner: RunnerId.of(`runner_${randomUUID()}`),
        workspaceId: WorkspaceId.of(workspaceId),
        harnesses: [HarnessId.of('dev'), HarnessId.of('other')],
        offer: RunnerOffer.of([]),
        claims: 'any',
        source: null,
      },
      at,
      { max: 20, after: null },
    )
  ).waiting
    .map((each) => each.id.value)
    .sort();

const provisionable = async (
  workspaceId: string,
  at: Date,
): Promise<string[]> =>
  (
    await awaiting.awaiting(WorkspaceId.of(workspaceId), at, {
      after: null,
      max: 20,
      withSecrets: true,
      avoiding: [],
    })
  ).waiting
    .map((each) => each.id.value)
    .sort();

const hitLimit = (runId: string, at: Date, message = LIMIT) =>
  new CompleteRunHandler(
    runs,
    context,
    clockAt(at),
    partial<RunFileSources>({}),
    holds,
  ).execute(new CompleteRunCommand(runId, RUNNER, 1, true, message));

describe('a harness usage limit', () => {
  it('holds every run of that harness in the workspace until the reset, then lets them all run again, with no run ended', async () => {
    const hitAt = new Date();
    const resetsAt = nextThreePm(hitAt);
    const workspaceId = `ws_${randomUUID()}`;
    const elsewhere = `ws_${randomUUID()}`;
    const limited = await inserted(
      workspaceId,
      'claimed',
      requestedByTask(randomUUID()),
    );
    const waiting = await inserted(workspaceId, 'queued');
    const otherHarness = await inserted(
      workspaceId,
      'queued',
      requestedBySpec(randomUUID()),
      'other',
    );
    const otherWorkspace = await inserted(elsewhere, 'queued');

    await hitLimit(limited, hitAt);

    const held = await runs.findById(RunId.of(limited));
    expect(held?.state).toBe('queued');
    expect(held?.hasEnded).toBe(false);
    expect(
      committed.some(
        (each) => each instanceof RunEnded && each.runId.value === limited,
      ),
    ).toBe(false);
    // The attempt leaves its runner and sandbox, so the run can return to the sandbox that keeps its working copy.
    expect(
      committed.some(
        (each) =>
          each instanceof RunHeldForUsageLimit && each.runId.value === limited,
      ),
    ).toBe(true);

    const soon = new Date(hitAt.getTime() + MINUTE);
    const justBefore = new Date(resetsAt.getTime() - 1);

    for (const at of [soon, justBefore]) {
      expect(await claimable(workspaceId, at)).toEqual([otherHarness]);
      expect(await provisionable(workspaceId, at)).toEqual([otherHarness]);
    }
    expect(await claimable(elsewhere, soon)).toEqual([otherWorkspace]);

    expect(await claimable(workspaceId, resetsAt)).toEqual(
      [limited, waiting, otherHarness].sort(),
    );
    expect(await provisionable(workspaceId, resetsAt)).toEqual(
      [limited, waiting, otherHarness].sort(),
    );
  });

  it('shows once for the workspace, and says each held run waits for the reset', async () => {
    const hitAt = new Date();
    const resetsAt = nextThreePm(hitAt);
    const workspaceId = `ws_${randomUUID()}`;
    const limited = await inserted(workspaceId, 'claimed');
    const waiting = await inserted(workspaceId, 'queued');
    const second = await inserted(workspaceId, 'claimed');

    await hitLimit(limited, hitAt);
    await hitLimit(second, new Date(hitAt.getTime() + MINUTE));

    const active = await holds.activeIn(WorkspaceId.of(workspaceId), hitAt);
    expect(active).toHaveLength(1);
    expect(active[0]).toMatchObject({
      limit: {
        message: "You've hit your weekly limit · resets 3pm (UTC)",
        resetsAt,
        resetKnown: true,
      },
      since: hitAt,
    });
    expect(await holds.activeIn(WorkspaceId.of(workspaceId), resetsAt)).toEqual(
      [],
    );

    const ids = [limited, waiting, second].map((each) => RunId.of(each));
    const waits = await reader.waits(ids, hitAt);
    expect(waits).toHaveLength(3);
    for (const wait of waits) {
      expect(wait.reason).toBe('usage-limit');
      expect(wait.resumesAt).toEqual(resetsAt);
    }
    // The reader takes the time it is given, as the claim does, not the database's clock.
    expect(
      (await reader.waits(ids, resetsAt)).some(
        (each) => each.reason === 'usage-limit',
      ),
    ).toBe(false);
  });

  it('moves the hold later when a run hits a later reset, and starts afresh once the old one has passed', async () => {
    const hitAt = new Date();
    const workspaceId = `ws_${randomUUID()}`;
    const first = await inserted(workspaceId, 'claimed');
    const second = await inserted(workspaceId, 'claimed');
    const third = await inserted(workspaceId, 'claimed');
    const later = new Date(hitAt.getTime() + 2 * 24 * HOUR);
    const unnamed = 'Claude usage limit reached.';

    await hitLimit(first, hitAt, unnamed);
    await hitLimit(
      second,
      hitAt,
      `Claude AI usage limit reached|${Math.floor(later.getTime() / 1000)}`,
    );

    expect(
      (await holds.activeIn(WorkspaceId.of(workspaceId), hitAt))[0],
    ).toMatchObject({
      limit: {
        message: 'Claude AI usage limit reached',
        resetsAt: new Date(Math.floor(later.getTime() / 1000) * 1000),
        resetKnown: true,
      },
      since: hitAt,
      runId: RunId.of(first),
    });

    // An earlier reset leaves the hold as it is, with the message of the limit it keeps.
    await hitLimit(third, new Date(hitAt.getTime() + MINUTE));
    expect(
      (await holds.activeIn(WorkspaceId.of(workspaceId), hitAt))[0],
    ).toMatchObject({
      limit: {
        message: 'Claude AI usage limit reached',
        resetsAt: new Date(Math.floor(later.getTime() / 1000) * 1000),
      },
    });

    const fourth = await inserted(workspaceId, 'claimed');
    const afterwards = new Date(later.getTime() + HOUR);
    await hitLimit(fourth, afterwards, unnamed);

    expect(
      (await holds.activeIn(WorkspaceId.of(workspaceId), afterwards))[0],
    ).toMatchObject({
      limit: { resetKnown: false },
      since: afterwards,
      runId: RunId.of(fourth),
    });
  });

  it('keeps the later reset when two runs hit the limit at the same time', async () => {
    const hitAt = new Date();
    const workspaceId = `ws_${randomUUID()}`;
    const later = new Date(hitAt.getTime() + 2 * 24 * HOUR);
    const [one, two] = await Promise.all([
      inserted(workspaceId, 'claimed'),
      inserted(workspaceId, 'claimed'),
    ]);

    await Promise.all([
      hitLimit(one, hitAt, 'Claude usage limit reached.'),
      hitLimit(
        two,
        hitAt,
        `Claude AI usage limit reached|${Math.floor(later.getTime() / 1000)}`,
      ),
    ]);

    expect(
      (await holds.activeIn(WorkspaceId.of(workspaceId), hitAt))[0],
    ).toMatchObject({
      limit: {
        resetsAt: new Date(Math.floor(later.getTime() / 1000) * 1000),
        resetKnown: true,
      },
    });
  });

  it('does not hold the runs when the limit words only appear in text after another error', async () => {
    const hitAt = new Date();
    const workspaceId = `ws_${randomUUID()}`;
    const run = await inserted(workspaceId, 'claimed');

    await hitLimit(
      run,
      hitAt,
      "session/prompt: Internal error: The tests failed. The log says: You've hit your weekly limit · resets 3pm (UTC)",
    );

    expect((await runs.findById(RunId.of(run)))?.state).toBe('failed');
    expect(await holds.activeIn(WorkspaceId.of(workspaceId), hitAt)).toEqual(
      [],
    );
  });
});

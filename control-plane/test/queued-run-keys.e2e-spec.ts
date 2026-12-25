import { randomUUID } from 'node:crypto';

import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { HarnessHolds } from '@runs/application/services/harness-holds.service';
import type { HeldHarnessKeys } from '@runs/application/services/held-harness-keys.service';
import { QueuedRunKeys } from '@runs/application/services/queued-run-keys.service';
import { RunClaims } from '@runs/application/services/run-claims.service';
import type { Run } from '@runs/domain/aggregates/run.aggregate';
import { RunSpec } from '@runs/domain/value-objects/run-spec.vo';
import { BuiltInHarnesses } from '@runs/infrastructure/harnesses/built-in-harnesses';
import { DrizzleExclusiveClaimLocks } from '@runs/infrastructure/persistence/drizzle/exclusive-claim-locks';
import { DrizzleRunWaits } from '@runs/infrastructure/persistence/drizzle/ledgers/run-waits.ledger';
import { DrizzleHarnessHoldRepository } from '@runs/infrastructure/persistence/drizzle/repositories/harness-hold.repository';
import { DrizzleRunRepository } from '@runs/infrastructure/persistence/drizzle/repositories/run.repository';
import { DrizzleWorkingCopyArchiveRepository } from '@runs/infrastructure/persistence/drizzle/repositories/working-copy-archive.repository';
import { RunSpecPersistence } from '@runs/infrastructure/persistence/drizzle/run-spec.persistence';
import { telemetryInMemory } from '@shared-kernel/application/ports/telemetry.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { RunnerOffer } from '@shared-kernel/domain/value-objects/runner-offer.vo';
import { SecretName } from '@shared-kernel/domain/value-objects/secret-name.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';
import { requestedBySpec } from './support/runs';
import * as schema from './support/schema';

const NOW = new Date('2026-12-21T12:00:00.000Z');

const KEY = 'CLAUDE_CODE_OAUTH_TOKEN';

const KEYED = 'claude-code';

const SPEC = {
  command: { executable: 'claude-agent-acp', args: [] },
  briefing: 'do the thing',
  handover: { options: [], noteLimit: 0 },
  resume: {},
};

// The workspace deleted its harness key: it holds none now.
const heldNone = partial<HeldHarnessKeys>({
  keyedBy: (key) => (key === KEY ? [HarnessId.of(KEYED)] : []),
  of: async () => [],
});

let database: TestDatabase;
let db: DrizzleDatabase;
let runs: DrizzleRunRepository;
let claims: RunClaims;
let keys: QueuedRunKeys;

beforeAll(async () => {
  database = await openDatabase('queued_run_keys');
  db = database.db;

  const context = new DrizzleContext(db);
  const events = { dispatch: async () => {} };

  runs = new DrizzleRunRepository(context, events);
  claims = new RunClaims(
    runs,
    telemetryInMemory(),
    { linkActiveSpanTo: async () => {} },
    new DrizzleExclusiveClaimLocks(context),
    new DrizzleWorkingCopyArchiveRepository(context, events),
    new DrizzleRunWaits(context),
    new HarnessHolds(
      new DrizzleHarnessHoldRepository(context),
      new BuiltInHarnesses(),
      { now: () => new Date(), sleep: async () => {} },
    ),
    { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
    heldNone,
  );
  keys = new QueuedRunKeys(runs, heldNone);
}, 60_000);

afterAll(async () => {
  await database.close();
});

// A run queued while its workspace held the key, so only a pool with egress may take it.
const queuedWearingTheKey = async (
  workspaceId: string,
  harness = KEYED,
): Promise<string> => {
  const id = randomUUID();
  const spec = RunSpec.of(SPEC).wearingHarnessKeys([SecretName.of(KEY)]);

  await db.insert(schema.run).values({
    id,
    workspaceId,
    harness,
    state: 'queued',
    placement: [],
    ...requestedBySpec(id),
    spec: RunSpecPersistence.toRow(spec),
    injectsSecrets: true,
  });

  return id;
};

const stored = async (id: string): Promise<Run> => {
  const run = await runs.findById(RunId.of(id));

  if (!run) {
    throw new Error(`Run ${id} is gone.`);
  }

  return run;
};

describe('queued runs keyed again once their workspace drops a harness key (R11-P2-129)', () => {
  it('drops the key from the queued runs of the harnesses that take it, in that workspace alone', async () => {
    const workspaceId = `ws_${randomUUID()}`;
    const keyed = await queuedWearingTheKey(workspaceId);
    const otherHarness = await queuedWearingTheKey(workspaceId, 'dev');
    const otherWorkspace = await queuedWearingTheKey(`ws_${randomUUID()}`);

    await keys.keyChanged(WorkspaceId.of(workspaceId), KEY);

    expect((await stored(keyed)).injectsSecrets).toBe(false);
    expect((await stored(keyed)).spec.harnessKeys).toEqual([]);
    expect((await stored(otherHarness)).injectsSecrets).toBe(true);
    expect((await stored(otherWorkspace)).injectsSecrets).toBe(true);
  });

  it('leaves every run without the key, claimed or queued, when a claim races the change', async () => {
    for (let round = 0; round < 20; round++) {
      const workspaceId = `ws_${randomUUID()}`;
      const ids = await Promise.all(
        [0, 1, 2].map(() => queuedWearingTheKey(workspaceId)),
      );

      await Promise.all([
        keys.keyChanged(WorkspaceId.of(workspaceId), KEY),
        claims.next(
          {
            runner: RunnerId.of(`runner_${randomUUID()}`),
            workspaceId: WorkspaceId.of(workspaceId),
            harnesses: [HarnessId.of(KEYED)],
            offer: RunnerOffer.of([]),
            claims: 'any',
            source: null,
          },
          NOW,
        ),
      ]);

      const after = await Promise.all(ids.map(stored));

      expect(after.every((run) => !run.injectsSecrets)).toBe(true);
      // A claim that lost every run of its page to the change takes none this time; the host asks again.
      expect(
        after.filter((run) => run.state === 'claimed').length,
      ).toBeLessThanOrEqual(1);
    }
  }, 60_000);
});

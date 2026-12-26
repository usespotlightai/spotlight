import { randomUUID } from 'node:crypto';

import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import type { RunnerClaimantsPort } from '@runners/application/ports/runner-claimants.port';
import type { RunnersPort } from '@runners/application/ports/runners.port';
import type { ReviewWorkPort } from '@runs/application/ports/review-work.port';
import { ClaimsTaken } from '@runs/application/services/claims-taken.service';
import { EgressSecretFetches } from '@runs/application/services/egress-secret-fetches.service';
import type { Run } from '@runs/domain/aggregates/run.aggregate';
import { claimer } from '@runs/domain/aggregates/run.fake-spec';
import { DrizzleRunRepository } from '@runs/infrastructure/persistence/drizzle/repositories/run.repository';
import type { BoundSecretsPort } from '@secrets/application/ports/bound-secrets.port';
import type { RunSecretFetchesPort } from '@secrets/application/ports/run-secret-fetches.port';
import { RunGrantEndings } from '@secrets/application/services/run-grant-endings.service';
import { RunGrantsChanges } from '@secrets/application/services/run-grants-changes';
import { RunSecretFetches } from '@secrets/application/services/run-secret-fetches.service';
import { RecipientPinnedError } from '@secrets/domain/exceptions/recipient-pinned.error';
import { DrizzleRunGrants } from '@secrets/infrastructure/persistence/drizzle/repositories/run-grants.repository';
import {
  InMemorySecrets,
  saveSecret,
  WORKSPACE,
} from '@secrets/testing/secrets.fakes.fake-spec';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';
import { eventually } from './support/eventually';
import { requestedBySpec } from './support/runs';
import * as schema from './support/schema';

const NOW = new Date('2026-12-26T09:00:00.000Z');

const FIRST = RunnerId.of('runner_1');

const SECOND = RunnerId.of('runner_2');

const clock = { now: () => NOW, sleep: async () => {} };

const signal = () => {
  let give = () => {};
  const given = new Promise<void>((resolve) => {
    give = resolve;
  });

  return { give, given };
};

describe('a runner that gives a run back while its egress fetches the secrets (e2e)', () => {
  let database: TestDatabase;
  let context: DrizzleContext;
  let runs: DrizzleRunRepository;
  let grants: DrizzleRunGrants;
  let changes: RunGrantsChanges;
  let sealed: RunSecretFetches;
  let taken: ClaimsTaken;
  let runId: RunId;

  beforeAll(async () => {
    database = await openDatabase('run_secret_fetch_races');
    context = new DrizzleContext(database.db);
    runs = new DrizzleRunRepository(context, { dispatch: async () => {} });
    grants = new DrizzleRunGrants(context, { dispatch: async () => {} });
    changes = new RunGrantsChanges(grants);

    const secrets = new InMemorySecrets();
    await saveSecret(secrets, 'secret_linear', {});
    sealed = new RunSecretFetches(changes, secrets, {
      recipientOf: (key) => ({ key }),
      seal: (_value, { key }) => `sealed for ${key}`,
    });
    taken = new ClaimsTaken(
      runs,
      partial<ReviewWorkPort>({}),
      partial<RunnersPort>({ release: async () => {} }),
      clock,
      partial<LoggerPort>({ info: () => {} }),
      new RunGrantEndings(changes, clock),
      context,
    );
  }, 60_000);

  afterAll(async () => {
    await database.close();
  });

  beforeEach(async () => {
    runId = RunId.of(randomUUID());
    await database.db.insert(schema.run).values({
      id: runId.value,
      workspaceId: WORKSPACE.value,
      harness: 'dev',
      state: 'claimed',
      claimedBy: FIRST.value,
      leaseExpiresAt: new Date(NOW.getTime() + 60_000),
      placement: [],
      ...requestedBySpec(runId.value),
      spec: {
        command: { executable: 'sh', args: [] },
        briefing: 'do the thing',
        handover: { options: [], noteLimit: 0 },
        resume: {},
        injectedSecrets: ['LINEAR_API_KEY'],
      },
    });
  });

  const stored = async (): Promise<Run> => {
    const found = await runs.findById(runId);

    if (!found) {
      throw new Error('the run is not there');
    }

    return found;
  };

  const fetching = (
    runner: RunnerId,
    key: string,
    through: RunSecretFetchesPort = sealed,
  ) =>
    new EgressSecretFetches(
      runs,
      through,
      new RunGrantEndings(changes, clock),
      { hosts: () => [] },
      partial<RunnerClaimantsPort>({ mayUseSecrets: async () => true }),
      partial<BoundSecretsPort>({}),
      context,
    )
      .fetchFor(
        {
          runnerId: runner.value,
          workspaceId: WORKSPACE.value,
          work: { kind: 'run', id: runId.value },
          sharedEgress: null,
        },
        key,
      )
      .then(({ secrets }) => secrets.map((each) => each.sealed));

  const oneWaitsForALock = () =>
    eventually(async () => {
      const { rows } = await database.db.execute(
        sql`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`,
      );

      return rows.length > 0;
    });

  const theSecondRunnerAloneGetsThem = async () => {
    await runs.save(
      (await stored()).claim(claimer(SECOND, WORKSPACE.value), NOW),
    );

    await expect(fetching(SECOND, 'key_2')).resolves.toEqual([
      'sealed for key_2',
    ]);
    await expect(fetching(SECOND, 'a stolen key')).rejects.toThrow(
      RecipientPinnedError,
    );
    await expect(fetching(FIRST, 'key_1')).resolves.toEqual([]);
    expect((await grants.find(runId))?.recipient?.key).toBe('key_2');
  };

  it('waits to give the run back until the fetch is recorded, and then lets go of it', async () => {
    const recorded = signal();
    const goOn = signal();
    const first = fetching(FIRST, 'key_1', {
      fetchSecrets: (request, whileHeld) =>
        sealed.fetchSecrets(request, (record) =>
          whileHeld(async () => {
            await record();
            recorded.give();
            await goOn.given;
          }),
        ),
    });

    await recorded.given;

    const back = taken.putBack(await stored(), FIRST, 'it may not use secrets');

    await oneWaitsForALock();
    expect((await stored()).isLeasedBy(FIRST)).toBe(true);
    goOn.give();
    await Promise.all([first, back]);

    expect((await stored()).state).toBe('queued');
    expect((await grants.find(runId))?.recipient).toBeNull();
    await theSecondRunnerAloneGetsThem();
  });

  it('records no fetch of a runner that gives the run back at that moment, and seals nothing to it', async () => {
    const givenBack = signal();
    // Starts outside the transaction below, on a connection of its own, and still sees the run with its runner.
    const first = givenBack.given.then(() => fetching(FIRST, 'key_1'));

    await context.inTransaction(async () => {
      await taken.putBack(await stored(), FIRST, 'it may not use secrets');
      givenBack.give();
      await oneWaitsForALock();
    });

    await expect(first).resolves.toEqual([]);
    expect(await grants.find(runId)).toBeNull();
    await theSecondRunnerAloneGetsThem();
  });

  it('locks a run only inside a transaction, where the lock lasts', async () => {
    await expect(runs.findLocked(runId)).rejects.toThrow(
      'A lock on a run needs a transaction',
    );
  });

  it('lets two egress requests of one runner record at the same time', async () => {
    const both = signal();
    let there = 0;
    const meeting: RunSecretFetchesPort = {
      fetchSecrets: (request, whileHeld) =>
        sealed.fetchSecrets(request, (record) =>
          whileHeld(async () => {
            there += 1;
            if (there === 2) {
              both.give();
            }
            // Each holds its lock on the run until the other one has it too.
            await both.given;
            await record();
          }),
        ),
    };

    await expect(
      Promise.all([
        fetching(FIRST, 'key_1', meeting),
        fetching(FIRST, 'key_1', meeting),
      ]),
    ).resolves.toEqual([['sealed for key_1'], ['sealed for key_1']]);
  });
});

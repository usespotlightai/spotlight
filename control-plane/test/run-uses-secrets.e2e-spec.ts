import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { Run } from '@runs/domain/aggregates/run.aggregate';
import { orderedFor } from '@runs/domain/aggregates/run.fake-spec';
import { RunSpec } from '@runs/domain/value-objects/run-spec.vo';
import { DrizzleRunRepository } from '@runs/infrastructure/persistence/drizzle/repositories/run.repository';
import { firstOf } from '@shared-kernel/domain/item-at';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';
import { requestedBySpec } from './support/runs';
import * as schema from './support/schema';

const BACKFILL = join(
  __dirname,
  '..',
  'drizzle',
  '20261225110604_backfill_run_uses_secrets.sql',
);

const IN_SANDBOX = [{ variable: 'APP_KEY', secret: 'DEV_APP_KEY' }];

describe('whether a run uses secrets, in its row (e2e)', () => {
  let database: TestDatabase;

  // A run as a Spotlight without the column stored it.
  const stored = async (
    spec: Readonly<Record<string, unknown>>,
    row: Partial<typeof schema.run.$inferInsert> = {},
  ): Promise<string> => {
    const id = randomUUID();

    await database.db.insert(schema.run).values({
      ...requestedBySpec(id),
      id,
      workspaceId: 'ws_uses_secrets',
      harness: 'dev',
      state: 'queued',
      placement: [],
      spec: {
        command: { executable: 'sh', args: [] },
        briefing: 'do the thing',
        handover: { options: [], noteLimit: 0 },
        resume: {},
        ...spec,
      },
      ...row,
    });

    return id;
  };

  const usesSecrets = async (id: string): Promise<boolean | undefined> =>
    firstOf(
      await database.db
        .select({ usesSecrets: schema.run.usesSecrets })
        .from(schema.run)
        .where(eq(schema.run.id, id)),
    )?.usesSecrets;

  beforeAll(async () => {
    database = await openDatabase('uses_secrets');
  });

  afterAll(async () => {
    await database.close();
  });

  it('is backfilled for the queued runs whose secrets egress injects or whose sandbox gets their real values, and no other', async () => {
    const inSandbox = await stored({ sandboxEnv: IN_SANDBOX });
    const injected = await stored(
      { injectedSecrets: ['LINEAR_API_KEY'] },
      { injectsSecrets: true },
    );
    const without = await stored({});
    const emptied = await stored({ sandboxEnv: [] });
    const nulled = await stored({ sandboxEnv: null });
    const ofAnotherHarness = await stored(
      { sandboxEnv: IN_SANDBOX },
      { harness: 'claude-code' },
    );
    const over = await stored(
      { sandboxEnv: IN_SANDBOX },
      { state: 'completed', endedAt: new Date() },
    );

    await database.db.execute(sql.raw(await readFile(BACKFILL, 'utf8')));

    expect(await usesSecrets(inSandbox)).toBe(true);
    expect(await usesSecrets(injected)).toBe(true);
    expect(await usesSecrets(without)).toBe(false);
    expect(await usesSecrets(emptied)).toBe(false);
    expect(await usesSecrets(nulled)).toBe(false);
    expect(await usesSecrets(ofAnotherHarness)).toBe(true);
    expect(await usesSecrets(over)).toBe(false);
  });

  it('is in the row of a run from the moment it is ordered', async () => {
    const runs = new DrizzleRunRepository(new DrizzleContext(database.db), {
      dispatch: async () => {},
    });
    const ordered = async (
      sandboxEnv: typeof IN_SANDBOX,
    ): Promise<boolean | undefined> => {
      const id = randomUUID();

      await runs.add(
        Run.enqueue({
          id: RunId.of(id),
          workspaceId: WorkspaceId.of('ws_uses_secrets'),
          harness: HarnessId.of('dev'),
          ...orderedFor.spec(),
          spec: RunSpec.of({
            command: { executable: 'sh', args: [] },
            briefing: 'do the thing',
            handover: { options: [], noteLimit: 0 },
            resume: {},
            sandboxEnv,
          }),
        }),
      );

      return usesSecrets(id);
    };

    expect(await ordered(IN_SANDBOX)).toBe(true);
    expect(await ordered([])).toBe(false);
  });
});

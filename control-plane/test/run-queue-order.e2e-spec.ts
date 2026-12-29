import { randomUUID } from 'node:crypto';

import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { OWN_POOL } from '@runs/domain/aggregates/run.fake-spec';
import {
  type ClaimCursor,
  ClaimOrder,
} from '@runs/domain/services/claim-order';
import { DrizzleAwaitingProvision } from '@runs/infrastructure/persistence/drizzle/readers/awaiting-provision.reader';
import { DrizzleRunRepository } from '@runs/infrastructure/persistence/drizzle/repositories/run.repository';
import { run } from '@runs/infrastructure/persistence/drizzle/schemas/run.schema';
import type { DomainEventDispatcher } from '@shared-kernel/application/ports/domain-event-dispatcher.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { RunnerOffer } from '@shared-kernel/domain/value-objects/runner-offer.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';
import { requestedBySpec } from './support/runs';

const NOW = new Date('2026-01-02T12:00:00.000Z');

const minutesAgo = (minutes: number): Date =>
  new Date(NOW.getTime() - minutes * 60_000);

const WORKSPACE = WorkspaceId.of('ws_1');

let database: TestDatabase;
let awaiting: DrizzleAwaitingProvision;
let runs: DrizzleRunRepository;

const queue = async (input: {
  readonly name: string;
  readonly asked: Date;
  readonly queued: Date;
  readonly priority?: number;
}): Promise<void> => {
  const id = randomUUID();

  await database.db.insert(run).values({
    ...requestedBySpec(id),
    id: input.name,
    workspaceId: WORKSPACE.value,
    harness: 'dev',
    state: 'queued',
    priority: input.priority ?? 0,
    createdAt: input.asked,
    queuedAt: input.queued,
    placement: [],
    spec: {
      command: { executable: 'sh', args: [] },
      briefing: 'do the thing',
      handover: { options: [], noteLimit: 0 },
      resume: {},
    },
  });
};

beforeAll(async () => {
  database = await openDatabase('run_queue_order');
  const context = new DrizzleContext(database.db);

  awaiting = new DrizzleAwaitingProvision(context);
  runs = new DrizzleRunRepository(
    context,
    partial<DomainEventDispatcher>({ dispatch: async () => {} }),
  );

  await queue({
    name: 'asked second',
    asked: minutesAgo(20),
    queued: minutesAgo(20),
  });
  await queue({
    name: 'nearer the end of its line',
    asked: minutesAgo(10),
    queued: minutesAgo(10),
    priority: 1,
  });
  await queue({
    name: 'asked first, back on the queue since a minute',
    asked: minutesAgo(30),
    queued: minutesAgo(1),
  });
}, 60_000);

afterAll(async () => {
  await database.close();
});

// Reads the queue in pages of one, as each page starts after the last run of the one before it.
const readInPages = async (
  page: (
    after: ClaimCursor | null,
  ) => Promise<Parameters<typeof ClaimOrder.cursorAfter>[0]>,
): Promise<readonly string[]> => {
  const names: string[] = [];
  let after: ClaimCursor | null = null;

  for (;;) {
    const read = await page(after);

    if (read.length === 0) {
      return names;
    }

    names.push(...read.map((each) => each.id.value));
    after = ClaimOrder.cursorAfter(read);
  }
};

const IN_ORDER = [
  'nearer the end of its line',
  'asked first, back on the queue since a minute',
  'asked second',
];

describe('the order of the queue in the database', () => {
  it('keeps the place of a run that went back on the queue, for a runner that asks', async () => {
    const read = await readInPages(
      async (after) =>
        (
          await runs.claimCandidates(
            {
              runner: RunnerId.of('runner_1'),
              workspaceId: WORKSPACE,
              harnesses: [HarnessId.of('dev')],
              offer: RunnerOffer.none(),
              claims: 'any',
              source: OWN_POOL,
            },
            NOW,
            { max: 1, after },
          )
        ).waiting,
    );

    expect(read).toEqual(IN_ORDER);
  });

  it('keeps the place of a run that went back on the queue, where Spotlight provisions runners', async () => {
    const read = await readInPages(
      async (after) =>
        (
          await awaiting.awaiting(WORKSPACE, NOW, {
            max: 1,
            after,
            avoiding: [],
          })
        ).waiting,
    );

    expect(read).toEqual(IN_ORDER);
  });
});

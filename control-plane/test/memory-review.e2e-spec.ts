import { randomUUID } from 'node:crypto';

import { MemoryProposalSet } from '@memory/domain/aggregates/memory-proposal-set.aggregate';
import { MemoryProposal } from '@memory/domain/entities/memory-proposal.entity';
import {
  MEMORY_PROPOSAL_SETS,
  type MemoryProposalSetRepository,
} from '@memory/domain/repositories/memory-proposal-set.repository';
import { MemoryBody } from '@memory/domain/value-objects/memory-body';
import { MemoryProposalId } from '@memory/domain/value-objects/memory-proposal-id.vo';
import { MemoryProposalSetId } from '@memory/domain/value-objects/memory-proposal-set-id.vo';
import { MemoryProvenance } from '@memory/domain/value-objects/memory-provenance.vo';
import { MemoryScope } from '@memory/domain/value-objects/memory-scope.vo';
import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import {
  TRANSACTION,
  type TransactionPort,
} from '@shared-kernel/application/ports/transaction.port';
import { firstOf, itemAt } from '@shared-kernel/domain/item-at';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { eventually } from './support/eventually';
import * as schema from './support/schema';
import { createTeam } from './support/team';

const NOW = new Date('2026-09-27T10:00:00.000Z');

interface ReviewBody {
  readonly runId: string;
  readonly memories: readonly {
    readonly id: string;
    readonly body: string;
    readonly state: string;
    readonly acceptedBy: { readonly id: string; readonly name: string } | null;
    readonly closedBy: { readonly id: string; readonly name: string } | null;
    readonly settledAt: string | null;
  }[];
}

interface InboxBody {
  readonly id: string;
  readonly taskId: string;
  readonly parts?: readonly {
    readonly id: string;
    readonly form: string | null;
    readonly about: string | null;
    readonly open: boolean;
    readonly unread: boolean;
  }[];
}

interface InboxRequestBody {
  readonly id: string;
  readonly taskId: string;
  readonly resolved: boolean;
  readonly unread: boolean;
}

let app: INestApplication;
let db: DrizzleDatabase;
let team: Awaited<ReturnType<typeof createTeam>>;

const proposing = async (
  bodies: readonly string[],
  kept: RunId | null = null,
): Promise<RunId> => {
  const runId = kept ?? RunId.of(`run_${randomUUID().slice(0, 8)}`);
  const sets = app.get<MemoryProposalSetRepository>(MEMORY_PROPOSAL_SETS);
  await app.get<TransactionPort>(TRANSACTION).inTransaction(async () => {
    const existing = await sets.forTaskLocked(team.list.id);
    const drafted = bodies.reduce(
      (set, body) =>
        set.remember(
          MemoryProposal.remembering({
            id: MemoryProposalId.of(randomUUID()),
            body: MemoryBody.of(body),
            scope: MemoryScope.of({ teamId: team.teamId }),
            provenance: MemoryProvenance.of({
              taskId: team.list.id,
              runId,
              steps: [5],
              notes: [],
            }),
            recordedAt: NOW,
          }),
        ),
      existing ??
        MemoryProposalSet.create({
          id: MemoryProposalSetId.of(randomUUID()),
          taskId: team.list.id,
          workspaceId: team.workspaceId,
        }),
    );

    if (existing) {
      await sets.save(drafted);
    } else {
      await sets.add(drafted);
    }
  });

  return runId;
};

const rejecting = (runId: RunId, id: string | undefined) =>
  served(app)
    .post(`${reviewPath(runId)}/${id}/reject`)
    .set(TEST_USER_HEADER, team.owner.value);

const accepting = (runId: RunId, id: string | undefined) =>
  served(app)
    .post(`${reviewPath(runId)}/${id}/accept`)
    .set(TEST_USER_HEADER, team.owner.value);

const proposalsOf = async (runId: RunId) =>
  bodyOf<ReviewBody>(
    await served(app)
      .get(reviewPath(runId))
      .set(TEST_USER_HEADER, team.owner.value)
      .expect(200),
  ).memories;

const reviewPath = (runId: RunId) =>
  `/api/teams/${team.teamId.value}/tasks/${team.list.id.value}/runs/${runId.value}/memories`;

const inboxIn = async (
  as: string,
  state: 'open' | 'resolved',
): Promise<readonly InboxBody[]> =>
  bodyOf<{ readonly items?: readonly InboxBody[] }>(
    await served(app)
      .get(`/api/workspaces/${team.slug}/inbox?state=${state}`)
      .set(TEST_USER_HEADER, as),
  ).items ?? [];

const inbox = async (as: string): Promise<readonly InboxBody[]> => [
  ...(await inboxIn(as, 'open')),
  ...(await inboxIn(as, 'resolved')),
];

const inboxRequestFor = (
  items: readonly InboxBody[],
  runId: RunId,
): InboxRequestBody | undefined =>
  firstOf(
    items.flatMap((each) =>
      (each.parts ?? []).flatMap((part) =>
        part.form === 'memories' && part.about === runId.value
          ? [
              {
                id: part.id,
                taskId: each.taskId,
                resolved: !part.open,
                unread: part.unread,
              },
            ]
          : [],
      ),
    ),
  );

beforeAll(async () => {
  app = await openApp();
  db = app.get(DRIZZLE);
  team = await createTeam(
    db,
    app.get(DrizzleTaskRepository),
    `memories-${randomUUID().slice(0, 8)}`,
  );
}, 60_000);

afterAll(async () => {
  await app.close();
});

describe('reviewing the memories a run proposed', () => {
  it('raises one inbox item for a run that proposed three memories', async () => {
    const runId = await proposing(['One.', 'Two.', 'Three.']);

    const item = await eventually(async () =>
      inboxRequestFor(await inbox(team.owner.value), runId),
    );
    const review = await served(app)
      .get(reviewPath(runId))
      .set(TEST_USER_HEADER, team.owner.value);

    expect(item.resolved).toBe(false);
    expect(item.unread).toBe(true);
    expect(
      bodyOf<ReviewBody>(review).memories.map((each) => each.body),
    ).toEqual(['One.', 'Two.', 'Three.']);
  });

  it('closes a rejected memory as the person’s decision, and resolves the item once nothing waits', async () => {
    const runId = await proposing(['Keep me.', 'Drop me.']);
    await eventually(async () =>
      inboxRequestFor(await inbox(team.owner.value), runId),
    );
    const proposals = await proposalsOf(runId);
    const keep = itemAt(proposals, 0);
    const drop = itemAt(proposals, 1);

    const rejected = await rejecting(runId, drop?.id);

    expect(rejected.status).toBe(200);
    expect(
      bodyOf<ReviewBody>(rejected).memories.map((each) => [
        each.body,
        each.state,
        each.closedBy?.name ?? null,
      ]),
    ).toEqual([
      ['Keep me.', 'proposed', null],
      ['Drop me.', 'closed', 'Ada'],
    ]);
    expect(
      inboxRequestFor(await inbox(team.owner.value), runId)?.resolved,
    ).toBe(false);

    await rejecting(runId, keep?.id).expect(200);

    const resolvedItem = await eventually(async () => {
      const item = inboxRequestFor(await inbox(team.owner.value), runId);
      return item?.resolved === true ? item : item?.resolved;
    });
    expect(resolvedItem.resolved).toBe(true);
  });

  it('accepts a memory as the person’s decision, and resolves the item once each one is accepted or dismissed', async () => {
    const runId = await proposing(['Accept me.', 'Dismiss me.']);
    await eventually(async () =>
      inboxRequestFor(await inbox(team.owner.value), runId),
    );
    const proposals = await proposalsOf(runId);

    const accepted = await accepting(runId, itemAt(proposals, 0)?.id);

    expect(accepted.status).toBe(200);
    expect(
      bodyOf<ReviewBody>(accepted).memories.map((each) => [
        each.body,
        each.state,
        each.acceptedBy?.name ?? null,
      ]),
    ).toEqual([
      ['Accept me.', 'accepted', 'Ada'],
      ['Dismiss me.', 'proposed', null],
    ]);
    expect(
      inboxRequestFor(await inbox(team.owner.value), runId)?.resolved,
    ).toBe(false);

    await rejecting(runId, itemAt(proposals, 1)?.id).expect(200);

    const resolvedItem = await eventually(async () => {
      const item = inboxRequestFor(await inbox(team.owner.value), runId);
      return item?.resolved === true ? item : item?.resolved;
    });
    expect(resolvedItem.resolved).toBe(true);
  });

  it('answers a second acceptance with a conflict, and dismisses an accepted memory', async () => {
    const runId = await proposing(['Accept me once.']);
    const only = firstOf(await proposalsOf(runId));

    await accepting(runId, only?.id).expect(200);

    expect((await accepting(runId, only?.id)).status).toBe(409);

    const dismissed = bodyOf<ReviewBody>(
      await rejecting(runId, only?.id).expect(200),
    );
    expect(
      dismissed.memories.map((each) => [
        each.state,
        each.acceptedBy?.name ?? null,
        each.closedBy?.name ?? null,
      ]),
    ).toEqual([['closed', 'Ada', 'Ada']]);
  });

  it('accepts nothing a person already dismissed', async () => {
    const runId = await proposing(['Dismiss me first.']);
    const only = firstOf(await proposalsOf(runId));

    await rejecting(runId, only?.id).expect(200);

    expect((await accepting(runId, only?.id)).status).toBe(409);
    expect(firstOf(await proposalsOf(runId))?.acceptedBy).toBeNull();
  });

  it('opens the item of a run again when it proposes more after everything it proposed was settled', async () => {
    const runId = await proposing(['Decide me first.']);
    await rejecting(runId, firstOf(await proposalsOf(runId))?.id).expect(200);
    await eventually(async () => {
      const item = inboxRequestFor(await inbox(team.owner.value), runId);
      return item?.resolved;
    });

    await proposing(['Ask me after the wait.'], runId);

    const reopened = await eventually(async () => {
      const item = inboxRequestFor(await inbox(team.owner.value), runId);
      return item && !item.resolved && item;
    });
    expect(reopened.resolved).toBe(false);
  });

  it('answers a second rejection of the same memory with a conflict', async () => {
    const runId = await proposing(['Decide me once.']);
    const only = firstOf(await proposalsOf(runId));

    await rejecting(runId, only?.id).expect(200);

    expect((await rejecting(runId, only?.id)).status).toBe(409);
  });

  it('decides a memory only under the run that proposed it', async () => {
    const first = await proposing(['From the first run.']);
    const earlier = firstOf(await proposalsOf(first));
    const second = await proposing(['From the second run.']);

    expect((await rejecting(second, earlier?.id)).status).toBe(404);
  });

  it('accepts a memory only under the run that proposed it, for someone who can reach its task, through its own team', async () => {
    const first = await proposing(['Accept me where I was proposed.']);
    const earlier = firstOf(await proposalsOf(first));
    const second = await proposing(['From another run.']);
    const stranger = randomUUID();
    await db.insert(schema.user).values({
      id: stranger,
      name: 'Dee',
      email: `${stranger}@example.com`,
    });
    const other = await createTeam(
      db,
      app.get(DrizzleTaskRepository),
      `other-${randomUUID().slice(0, 8)}`,
    );

    expect((await accepting(second, earlier?.id)).status).toBe(404);
    expect(
      (
        await served(app)
          .post(`${reviewPath(first)}/${earlier?.id}/accept`)
          .set(TEST_USER_HEADER, stranger)
      ).status,
    ).toBe(404);
    expect(
      (
        await served(app)
          .post(
            `/api/teams/${other.teamId.value}/tasks/${team.list.id.value}/runs/${first.value}/memories/${earlier?.id}/accept`,
          )
          .set(TEST_USER_HEADER, other.owner.value)
      ).status,
    ).toBe(404);
    expect(firstOf(await proposalsOf(first))?.state).toBe('proposed');
  });

  it('shows nothing to anyone outside the task’s workspace', async () => {
    const runId = await proposing(['Private.']);
    const stranger = randomUUID();
    await db.insert(schema.user).values({
      id: stranger,
      name: 'Cy',
      email: `${stranger}@example.com`,
    });

    const read = await served(app)
      .get(reviewPath(runId))
      .set(TEST_USER_HEADER, stranger);
    await eventually(async () =>
      inboxRequestFor(await inbox(team.owner.value), runId),
    );

    expect(read.status).toBe(404);
    expect(
      (
        await served(app)
          .get(`/api/workspaces/${team.slug}/inbox`)
          .set(TEST_USER_HEADER, stranger)
      ).status,
    ).toBe(404);
  });

  it('shows the item of a task nobody is assigned to everyone on the team', async () => {
    const runId = await proposing(['For the team.']);
    const teammate = randomUUID();
    await db.insert(schema.user).values({
      id: teammate,
      name: 'Bea',
      email: `${teammate}@example.com`,
    });
    await db.insert(schema.workspaceMember).values({
      workspaceId: team.workspaceId.value,
      userId: teammate,
      role: 'member',
    });
    await db.insert(schema.teamMember).values({
      workspaceId: team.workspaceId.value,
      teamId: team.teamId.value,
      userId: teammate,
    });

    await eventually(async () =>
      inboxRequestFor(await inbox(team.owner.value), runId),
    );
    expect(inboxRequestFor(await inbox(teammate), runId)).toBeUndefined();

    await db
      .update(schema.task)
      .set({ assigneeId: null })
      .where(eq(schema.task.id, team.list.id.value));

    const seen = inboxRequestFor(await inbox(teammate), runId);
    expect(seen?.resolved).toBe(false);

    const read = await served(app)
      .post(`/api/workspaces/${team.slug}/inbox/requests/${seen?.id}/read`)
      .set(TEST_USER_HEADER, teammate);
    expect(read.status).toBe(204);
    expect(inboxRequestFor(await inbox(teammate), runId)?.unread).toBe(false);
    expect(inboxRequestFor(await inbox(team.owner.value), runId)?.unread).toBe(
      true,
    );

    await db
      .update(schema.task)
      .set({ assigneeId: team.owner.value })
      .where(eq(schema.task.id, team.list.id.value));
  });
});

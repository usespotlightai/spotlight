import { randomUUID } from 'node:crypto';

import { TaskDeletionReactions } from '@change-review/application/events/handlers/task-deletion-reactions.handler';
import { PushDiff } from '@change-review/domain/aggregates/push-diff.aggregate';
import { CommitSha } from '@change-review/domain/value-objects/commit-sha.vo';
import { PushDiffId } from '@change-review/domain/value-objects/push-diff-id.vo';
import { Pusher } from '@change-review/domain/value-objects/pusher.vo';
import { WAITING_LIMIT_MS } from '@change-review/domain/value-objects/runner-assignment.vo';
import { DrizzlePushDiffRepository } from '@change-review/infrastructure/persistence/drizzle/repositories/push-diff.repository';
import { pushDiff } from '@change-review/infrastructure/persistence/drizzle/schemas/push-diff.schema';
import type { INestApplication } from '@nestjs/common';
import { EventDelivery } from '@platform/events/event-delivery';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { eventually } from './support/eventually';
import { deleteRunnersOf } from './support/runners';
import * as schema from './support/schema';
import { createTeam } from './support/team';

const HOST = `host-pushdiff-${randomUUID().slice(0, 8)}`;
const IMAGE = 'ghcr.io/acme/runner:main';
const POOL_TOKEN = `${'d'.repeat(8)}${randomUUID().replaceAll('-', '')}`;

let app: INestApplication;
let db: DrizzleDatabase;
let team: Awaited<ReturnType<typeof createTeam>>;

const http = () => served(app);

interface Assignment {
  readonly runnerId: string;
  readonly token: string;
}

const claim = async (): Promise<Assignment | null> => {
  const answer = await http()
    .post('/api/hosts/claim')
    .set('Authorization', `Bearer ${POOL_TOKEN}`)
    .send({ host: HOST, image: IMAGE });

  return answer.status === 200 ? bodyOf<Assignment>(answer) : null;
};

const sha = (digit: string): CommitSha => {
  const parsed = CommitSha.parsed(digit.repeat(40));

  if (!parsed) {
    throw new Error(`${digit} makes no commit sha.`);
  }

  return parsed;
};

const aWaitingDiff = async (): Promise<string> => {
  const id = randomUUID();

  await app.get(DrizzlePushDiffRepository, { strict: false }).add(
    PushDiff.record({
      id: PushDiffId.of(id),
      workspaceId: team.workspaceId,
      taskId: TaskId.of(randomUUID()),
      pullRequest: PullRequestUrl.of('https://github.com/acme/widgets/pull/7'),
      push: {
        head: sha('b'),
        baseTip: sha('a'),
        pushedBy: Pusher.of('octocat'),
        pushedAt: new Date(),
      },
      placement: RunnerPlacement.anywhere(),
      now: new Date(),
    }),
  );

  return id;
};

const failedBy = (runner: Assignment, diffId: string) =>
  http()
    .post(`/api/push-diffs/${diffId}/failure`)
    .set('Authorization', `Bearer ${runner.token}`)
    .send({ reason: 'The fetch broke off.' })
    .expect(204);

const renewedBy = (runner: Assignment, diffId: string) =>
  http()
    .post(`/api/push-diffs/${diffId}/lease`)
    .set('Authorization', `Bearer ${runner.token}`);

beforeAll(async () => {
  app = await openApp();
  db = app.get(DRIZZLE);
  team = await createTeam(
    db,
    app.get(DrizzleTaskRepository),
    `pushdiff-${randomUUID().slice(0, 8)}`,
  );
  await http()
    .post(`/api/v1/resources/workspaces/${team.workspaceId.value}/runner-pools`)
    .set(TEST_USER_HEADER, team.owner.value)
    .set('Idempotency-Key', randomUUID())
    .send({ key: 'hosts', labels: ['linux'], token: POOL_TOKEN })
    .expect(201);
  await http()
    .put(`/api/hosts/${HOST}`)
    .set('Authorization', `Bearer ${POOL_TOKEN}`)
    .send({
      bootId: 'boot_1',
      name: 'build-box',
      release: '0.1.0',
      containerRuntime: 'docker',
      capacity: 30,
      running: [],
      images: [
        {
          image: IMAGE,
          isDefault: true,
          harnesses: [{ id: 'dev', models: [] }],
        },
      ],
    })
    .expect(200);
}, 60_000);

afterAll(async () => {
  await deleteRunnersOf(db, team.workspaceId.value);
  await app.close();
});

const wordOf = (diffId: string) =>
  and(
    eq(schema.eventOutbox.kind, 'push-diff.lease-released'),
    sql`${schema.eventOutbox.payload}::text like ${`%${diffId}%`}`,
  );

const deliveryOf = (diffId: string) =>
  and(
    eq(
      schema.eventDelivery.subscriber,
      'change-review.release-runner-of-push-diff',
    ),
    inArray(
      schema.eventDelivery.eventId,
      db
        .select({ id: schema.eventOutbox.id })
        .from(schema.eventOutbox)
        .where(wordOf(diffId)),
    ),
  );

const wordCame = (diffId: string) =>
  eventually(async () => {
    await app.get(EventDelivery).drain(5_000);

    const delivered = await db
      .select({ id: schema.eventDelivery.eventId })
      .from(schema.eventDelivery)
      .where(
        and(deliveryOf(diffId), isNotNull(schema.eventDelivery.deliveredAt)),
      );

    return delivered.length > 0;
  });

// A server that stops after it told the runners, and before it noted so, leaves the word to be heard again.
const wordCameAgain = async (diffId: string) => {
  await db
    .update(schema.eventDelivery)
    .set({ deliveredAt: null, dueAt: new Date() })
    .where(deliveryOf(diffId));
  await wordCame(diffId);
};

const failedOnceAndClaimedAgain = async () => {
  const diffId = await aWaitingDiff();
  const first = await eventually(claim);

  await failedBy(first, diffId);

  const second = await eventually(claim);

  expect(second.runnerId).not.toBe(first.runnerId);
  await wordCame(diffId);

  return { diffId, first, second };
};

describe('the runner of a push diff', () => {
  it('works on when word that the runner before it failed comes after it claimed the diff', async () => {
    const { diffId, first, second } = await failedOnceAndClaimedAgain();

    // The first word may have come before the claim. This one comes after it.
    await wordCameAgain(diffId);

    expect((await renewedBy(first, diffId)).status).toBe(401);
    expect((await renewedBy(second, diffId)).status).toBe(200);
  });

  it('ends with every other runner of the diff at a word from a server that did not name the runner', async () => {
    const { diffId, second } = await failedOnceAndClaimedAgain();

    await db
      .update(schema.eventOutbox)
      .set({
        payload: sql`(${schema.eventOutbox.payload}::jsonb - 'runner')::json`,
      })
      .where(wordOf(diffId));
    await wordCameAgain(diffId);

    expect((await renewedBy(second, diffId)).status).toBe(401);
  });

  const diffs = () => app.get(DrizzlePushDiffRepository, { strict: false });

  const stored = async (diffId: string): Promise<PushDiff> => {
    const diff = await diffs().find(PushDiffId.of(diffId));

    if (!diff) {
      throw new Error(`No push diff ${diffId} is stored.`);
    }

    return diff;
  };

  it('reads on for the newer push once its commit is pushed back, and the diff is of that push', async () => {
    const diffId = await aWaitingDiff();
    const runner = await eventually(claim);
    const later = new Date(Date.now() + 60_000);
    const push = {
      head: sha('b'),
      baseTip: sha('c'),
      pushedBy: Pusher.of('hubot'),
      pushedAt: later,
    };

    await diffs().save((await stored(diffId)).pushedAgain(push, later));

    const again = await stored(diffId);

    expect(again.push).toEqual(push);
    expect(again.recordedAt).toEqual(later);
    expect((await renewedBy(runner, diffId)).status).toBe(200);
  });

  const passedOn: Readonly<Record<string, (diffId: string) => Promise<void>>> =
    {
      'another runner claims the diff': async () => {
        await eventually(claim);
      },
      'the diff fails after its wait': async (diffId) => {
        const tooLate = new Date(Date.now() + 2 * WAITING_LIMIT_MS);

        await diffs().save((await stored(diffId)).expireWait(tooLate));
      },
      'a newer push replaces the diff': async (diffId) => {
        await diffs().save((await stored(diffId)).supersededAt(new Date()));
      },
      'the diff is deleted with its task': async (diffId) => {
        await app
          .get(TaskDeletionReactions, { strict: false })
          .removePushDiffs((await stored(diffId)).taskId);
      },
    };

  it.each(Object.keys(passedOn))(
    'ends when its lease ran out, it never said so, and %s',
    async (how) => {
      const diffId = await aWaitingDiff();
      const silent = await eventually(claim);

      await db
        .update(pushDiff)
        .set({ leaseExpiresAt: new Date(Date.now() - 1_000) })
        .where(eq(pushDiff.id, diffId));
      await passedOn[how](diffId);
      await wordCame(diffId);

      const ended = await db
        .select({ id: schema.runner.id })
        .from(schema.runner)
        .where(
          and(
            eq(schema.runner.workId, diffId),
            isNotNull(schema.runner.endedAt),
          ),
        );

      expect(ended.map((each) => each.id)).toEqual([silent.runnerId]);
    },
  );
});

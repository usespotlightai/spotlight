import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import * as schema from './support/schema';
import { seatTeam } from './support/team';

describe('the notices about the ceiling of an agent (e2e)', () => {
  let app: INestApplication;
  let db: DrizzleDatabase;
  let seat: Awaited<ReturnType<typeof seatTeam>>;
  let agentId: string;

  const team = `resting-${randomUUID().slice(0, 8)}`;

  const capsAt = (monthlyCeiling: number) =>
    served(app)
      .patch(`/api/agents/${agentId}`)
      .set(TEST_USER_HEADER, seat.owner)
      .send({ monthlyCeiling })
      .expect(200);

  // The open notices about the agent.
  const open = async (): Promise<readonly string[]> =>
    (
      await db
        .select()
        .from(schema.notice)
        .where(eq(schema.notice.teamId, team))
    )
      .filter(
        (each) =>
          each.resolvedAt === null && each.subject.endsWith(`:${agentId}`),
      )
      .map((each) => each.headline);

  const NOTICES = { timeout: 30_000, interval: 200 };

  beforeAll(async () => {
    app = await openApp();
    db = app.get<DrizzleDatabase>(DRIZZLE);
    seat = await seatTeam(db, team);
    agentId = bodyOf<{ id: string }>(
      await served(app)
        .post(`/api/teams/${team}/agents`)
        .set(TEST_USER_HEADER, seat.member)
        .send({ name: 'Juno' })
        .expect(201),
    ).id;

    const month = new Date().toISOString().slice(0, 7);

    await db.insert(schema.agentSpend).values({
      agentId,
      month,
      workspaceId: team,
      teamId: team,
      stopped: false,
      announced: [],
    });
    await db.insert(schema.agentCharge).values({
      agentId,
      key: randomUUID(),
      month,
      dollars: 40,
      state: 'settled',
      estimated: false,
      chargedAt: new Date(),
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it('come and go with what the agent spent and with its ceiling, one at a time', async () => {
    const near = 'Juno keeps the rest of its monthly ceiling for questions';
    const reached = 'Juno reached its monthly ceiling';

    await capsAt(48);
    await expect.poll(open, NOTICES).toEqual([near]);

    await capsAt(40);
    await expect.poll(open, NOTICES).toEqual([reached]);

    // Raised, but not by enough for its own work.
    await capsAt(45);
    await expect.poll(open, NOTICES).toEqual([near]);

    await capsAt(100);
    await expect.poll(open, NOTICES).toEqual([]);
  }, 120_000);
});

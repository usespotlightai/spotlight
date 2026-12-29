import { randomUUID } from 'node:crypto';

import { BUILT_IN_LINES } from '@lines/domain/services/built-in-lines';
import { DrizzleLineRepository } from '@lines/infrastructure/persistence/drizzle/repositories/line.repository';
import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { eventually } from './support/eventually';
import { definitionOf } from './support/line-definition';
import * as schema from './support/schema';

describe('setting up the team a workspace starts with (e2e)', () => {
  let app: INestApplication;
  let db: DrizzleDatabase;
  let owner: string;

  beforeAll(async () => {
    app = await openApp();
    db = app.get<DrizzleDatabase>(DRIZZLE);
    owner = randomUUID();
    await db
      .insert(schema.user)
      .values({ id: owner, name: 'Ada', email: `${owner}@example.com` });
  });

  afterAll(async () => {
    await app.close();
  });

  const read = (path: string) =>
    served(app).get(`/api/${path}`).set(TEST_USER_HEADER, owner);

  it('reads as done only once the workspace has its team, and the team its lines and its setup task', async () => {
    const slug = `acme-${randomUUID().slice(0, 8)}`;
    const created = await served(app)
      .post('/api/workspaces')
      .set(TEST_USER_HEADER, owner)
      .send({
        name: 'Acme',
        slug,
        teamName: 'Core',
        survey: { jobFunction: 'engineering' },
      })
      .expect(201);
    const made = bodyOf<{ id: string; teams: { id: string }[] }>(created);
    const teamId = made.teams[0].id;

    const workspace = await eventually(async () => {
      const body = bodyOf<{
        setupStatus: string;
        teams: { id: string }[];
      }>(await read(`workspaces/${slug}`).expect(200));

      return body.setupStatus === 'done' && body;
    });

    expect(workspace.teams.map((each) => each.id)).toEqual([teamId]);

    await eventually(async () => {
      const body = bodyOf<{ provisioning: string }>(
        await read(`teams/${teamId}/configuration/onboarding`).expect(200),
      );

      return body.provisioning === 'done';
    });

    const lines = await db
      .select({ key: schema.line.key })
      .from(schema.line)
      .where(eq(schema.line.teamId, teamId));
    const setup = await db
      .select({ id: schema.task.id })
      .from(schema.task)
      .innerJoin(schema.taskNote, eq(schema.taskNote.taskId, schema.task.id))
      .where(
        and(
          eq(schema.task.workspaceId, made.id),
          eq(schema.taskNote.form, 'setup'),
        ),
      );

    expect(lines.map((each) => each.key)).toEqual(['delivery', 'review']);
    expect(setup).toHaveLength(1);
  });

  it('welcomes the team on the delivery line its people made before the built-in lines opened', async () => {
    const lines = app.get(DrizzleLineRepository);
    const ofTeam = lines.ofTeam.bind(lines);
    // The first to ask which lines the team has gets the answer after a person made one.
    vi.spyOn(lines, 'ofTeam').mockImplementationOnce(async (teamId) => {
      await served(app)
        .post(`/api/v1/resources/teams/${teamId.value}/lines`)
        .set(TEST_USER_HEADER, owner)
        .set('Idempotency-Key', randomUUID())
        .send({
          ...definitionOf(BUILT_IN_LINES[0]),
          key: 'shipping',
          name: 'Shipping',
        })
        .expect(201);

      return ofTeam(teamId);
    });

    const created = await served(app)
      .post('/api/workspaces')
      .set(TEST_USER_HEADER, owner)
      .send({
        name: 'Acme',
        slug: `acme-${randomUUID().slice(0, 8)}`,
        teamName: 'Core',
        survey: { jobFunction: 'engineering' },
      })
      .expect(201);
    const teamId = bodyOf<{ teams: { id: string }[] }>(created).teams[0].id;

    await eventually(async () => {
      const answer = await read(`teams/${teamId}/configuration/onboarding`);

      return (
        answer.status === 200 &&
        bodyOf<{ provisioning: string }>(answer).provisioning === 'done'
      );
    });
    await eventually(async () => {
      const made = await db
        .select({ key: schema.line.key })
        .from(schema.line)
        .where(eq(schema.line.teamId, teamId));

      return made.length === 2;
    });

    const opened = await db
      .select({ key: schema.line.key })
      .from(schema.line)
      .where(eq(schema.line.teamId, teamId));
    const setup = await db
      .select({ line: schema.line.key })
      .from(schema.task)
      .innerJoin(schema.taskNote, eq(schema.taskNote.taskId, schema.task.id))
      .innerJoin(schema.station, eq(schema.station.id, schema.task.stationId))
      .innerJoin(schema.line, eq(schema.line.id, schema.station.lineId))
      .where(
        and(eq(schema.line.teamId, teamId), eq(schema.taskNote.form, 'setup')),
      );

    expect(opened.map((each) => each.key).sort()).toEqual([
      'review',
      'shipping',
    ]);
    expect(setup).toEqual([{ line: 'shipping' }]);
  });
});

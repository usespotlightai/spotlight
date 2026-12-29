import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { eq, inArray } from 'drizzle-orm';

import {
  conformsAsResource,
  type ResourceFixture,
} from './support/resource-conformance';
import * as schema from './support/schema';
import { seatTeam } from './support/team';

const JUNO = {
  key: 'juno',
  name: 'Juno',
  role: 'Fixes flaky tests',
  harness: 'claude-code',
  prompt: 'Ask before you change the CI setup.',
  repositories: ['acme/api'],
  tools: ['sentry.list-issues'],
  monthlyCeiling: 40,
  avatar: { shape: 'flower', color: 'amber' },
  tasks: { lines: [], file: 'automatic', maxOpen: 3 },
  routines: [
    {
      key: 'shared-causes',
      cron: '0 8 * * 1-5',
      timezone: 'Europe/Luxembourg',
      instruction: 'Read the incidents that ended since last time.',
    },
    {
      key: 'red-main',
      on: 'github.checks.failed',
      match: { branch: 'main' },
      instruction: 'Find the change that broke it.',
    },
  ],
};

const seated = async (app: INestApplication): Promise<ResourceFixture> => {
  const db = app.get<DrizzleDatabase>(DRIZZLE);
  const workspaceId = `agents-${randomUUID().slice(0, 8)}`;
  const seat = await seatTeam(db, workspaceId);

  return {
    admin: seat.owner,
    viewer: seat.member,
    collection: `/api/v1/resources/teams/${workspaceId}/agents`,
    item: (id) => `/api/v1/resources/agents/${id}`,
    importing: (address) =>
      `/api/v1/resources/workspaces/${workspaceId}/agents/import?address=${encodeURIComponent(address)}`,
    listing: (within) => `/api/v1/resources/workspaces/${within}/agents`,
    workspaceOf: () => workspaceId,
    address: 'team/juno',
    valid: JUNO,
    changed: { ...JUNO, name: 'Ada', monthlyCeiling: 60 },
    changedAgain: { ...JUNO, routines: [] },
    invalid: {
      body: {
        ...JUNO,
        routines: [{ key: 'often', cron: 'soon', instruction: 'Look.' }],
      },
      path: 'routines[0]',
    },
    close: async () => {
      await db
        .delete(schema.idempotentCreate)
        .where(
          inArray(schema.idempotentCreate.scope, [
            `person:${seat.owner}`,
            `person:${seat.member}`,
          ]),
        );
      await db
        .delete(schema.configurationChange)
        .where(eq(schema.configurationChange.workspaceId, workspaceId));
      await db
        .delete(schema.workspaceToken)
        .where(eq(schema.workspaceToken.workspaceId, workspaceId));
      await db
        .delete(schema.agent)
        .where(eq(schema.agent.workspaceId, workspaceId));
      await seat.unseat();
    },
  };
};

conformsAsResource({ kind: 'agent', open: seated });

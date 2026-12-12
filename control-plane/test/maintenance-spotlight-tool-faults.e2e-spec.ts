import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { aToolCallPattern } from '@maintenance/domain/aggregates/usage-pattern.fake-spec';
import {
  PATTERNS,
  type PatternRepository,
} from '@maintenance/domain/repositories/pattern.repository';
import { usagePatternTypeOf } from '@maintenance/domain/services/usage-pattern-type';
import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp } from './support/app';
import * as schema from './support/schema';
import { type CreatedTeam, createTeam } from './support/team';

const MIGRATION = readFileSync(
  join(
    __dirname,
    '..',
    'drizzle',
    '20261212012232_r11_spotlight_tool_faults_station.sql',
  ),
  'utf8',
);

const CALLS = [
  ['gh pr create', 'To get started with GitHub CLI, please run: gh auth login'],
  ['gh pr edit', 'GraphQL: Resource not accessible by integration'],
  [
    'gh pr create',
    'a pull request for branch "fix" into branch "main" already exists',
  ],
  [
    'git push',
    'remote: error: GH006: Protected branch update failed for refs/heads/main.',
  ],
  [
    'git push',
    'remote: Permission to acme/api.git denied to bot. fatal: The requested URL returned error: N',
  ],
  ['git push', '! [rejected] main -> main (non-fast-forward)'],
  ['gh pr list', 'To get started with GitHub CLI, please run: gh auth login'],
  ['gh run view', 'run N not found'],
  ['git status', 'fatal: not a git repository'],
] as const;

let app: INestApplication;
let db: DrizzleDatabase;
let team: CreatedTeam;

beforeAll(async () => {
  app = await openApp();
  db = app.get<DrizzleDatabase>(DRIZZLE);
  team = await createTeam(
    db,
    app.get(DrizzleTaskRepository),
    `tool-faults-${randomUUID().slice(0, 8)}`,
  );
});

afterAll(async () => {
  await app.close();
});

describe('moving stored patterns of a call Spotlight’s own tools replace (R11-P3-22)', () => {
  it('retypes the stored unrouted patterns exactly as detection now types them', async () => {
    const patterns = app.get<PatternRepository>(PATTERNS);
    const made = CALLS.map(([command, error]) =>
      aToolCallPattern({
        id: randomUUID(),
        detector: 'failing-tool-call',
        command,
        error,
        tasks: ['task_a', 'task_b', 'task_c'],
        at: new Date(),
        place: {
          workspaceId: team.workspaceId,
          teamId: team.teamId,
          lineId: team.line.id,
        },
      }),
    );
    const ids = made.map((each) => each.id.value);

    for (const each of made) {
      await patterns.add(each);
    }

    await db
      .update(schema.pattern)
      .set({ type: 'codebase' })
      .where(inArray(schema.pattern.id, ids));
    await db.execute(sql.raw(MIGRATION));

    const stored = new Map(
      (
        await db
          .select({ id: schema.pattern.id, type: schema.pattern.type })
          .from(schema.pattern)
          .where(inArray(schema.pattern.id, ids))
      ).map((each) => [each.id, each.type]),
    );

    expect(
      made.map((each) => [each.summary, stored.get(each.id.value)]),
    ).toEqual(
      made.map((each) => [
        each.summary,
        each.evidence.source === 'usage'
          ? usagePatternTypeOf(each.evidence.finding)
          : null,
      ]),
    );
    expect(
      [...stored.values()].filter((type) => type === 'station'),
    ).toHaveLength(5);
  });
});

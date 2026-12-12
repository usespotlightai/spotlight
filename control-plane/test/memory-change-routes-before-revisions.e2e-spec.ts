import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { UsageDetector } from '@maintenance/domain/value-objects/usage-detector';
import { UsageFinding } from '@maintenance/domain/value-objects/usage-finding.vo';
import { DrizzlePatternRepository } from '@maintenance/infrastructure/persistence/drizzle/repositories/pattern.repository';
import { pattern } from '@maintenance/infrastructure/persistence/drizzle/schemas/maintenance.schema';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import type { LogFields } from '@shared-kernel/application/ports/logger.port';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';

const MIGRATION = readFileSync(
  join(
    __dirname,
    '../drizzle/20261212163035_r11_memory_change_routes_withdrawn.sql',
  ),
  'utf8',
);

const NOW = new Date('2026-12-02T14:20:00.000Z');
const DAY = 24 * 60 * 60 * 1000;

let database: TestDatabase;
let patterns: DrizzlePatternRepository;
const warnings: { fields: LogFields; message: string }[] = [];

beforeAll(async () => {
  database = await openDatabase('memory_change_routes');
  patterns = new DrizzlePatternRepository(
    new DrizzleContext(database.db),
    { dispatch: async () => {} },
    {
      debug: () => undefined,
      info: () => undefined,
      warn: (fields, message) => {
        warnings.push({ fields, message });
      },
      error: () => undefined,
    },
  );
}, 60_000);

afterAll(async () => {
  await database.close();
});

beforeEach(() => {
  warnings.length = 0;
});

const found = (
  lineId: LineId,
  detector: UsageDetector,
  subject: string,
): Pattern =>
  Pattern.ofFinding({
    id: PatternId.of(randomUUID()),
    workspaceId: WorkspaceId.of(`ws_${randomUUID()}`),
    teamId: TeamId.of(`team_${randomUUID()}`),
    lineId,
    finding: UsageFinding.found({
      detector,
      stationId: StationId.of('station_terms'),
      subject,
      summary: `${detector} on ${subject}`,
      proposal: null,
      measure: { value: 10, threshold: 10, unit: 'runs', currency: null },
      runs: 10,
      tasks: 10,
      from: new Date(NOW.getTime() - DAY),
      to: NOW,
      agentFingerprint: null,
      facts: [],
      examples: [
        {
          runId: RunId.of(randomUUID()),
          taskId: TaskId.of('task_1'),
          beganAt: NOW,
          note: 'Accepted after a correction',
          output: null,
          steps: [],
        },
      ],
      namedTasks: [],
    }),
    now: NOW,
    surfaces: true,
  });

// What #1344 left of a pattern routed to an upkeep proposal: its route, with neither a revision nor a retirement.
const routedBeforeRevisions = async (
  each: Pattern,
  state: 'fixing' | 'resolved',
): Promise<void> => {
  await database.db
    .update(pattern)
    .set({
      state,
      routeKind: 'memory-change',
      routeMemoryId: randomUUID(),
      fixingSince: NOW,
    })
    .where(eq(pattern.id, each.id.value));
};

const stored = async (ids: readonly PatternId[]): Promise<string[]> =>
  (
    await database.db
      .select({ id: pattern.id })
      .from(pattern)
      .where(
        inArray(
          pattern.id,
          ids.map((each) => each.value),
        ),
      )
  )
    .map((each) => each.id)
    .sort();

const migrated = async (): Promise<void> => {
  for (const statement of MIGRATION.split('--> statement-breakpoint')) {
    if (statement.trim()) {
      await database.db.execute(sql.raw(statement));
    }
  }
};

describe('memory-change routes stored before #1344 (e2e)', () => {
  it('skips one that does not load from a load of the line that asks to, and names it in a warning, while a load that does not ask, or of it alone, still fails', async () => {
    const lineId = LineId.of(`line_${randomUUID()}`);
    const broken = found(lineId, 'ineffective-memory', randomUUID());
    const healthy = found(lineId, 'hand-off-bounce', `station_${randomUUID()}`);
    await patterns.add(broken);
    await patterns.add(healthy);
    await routedBeforeRevisions(broken, 'resolved');

    const onLine = await patterns.ofLine(lineId, 'skip');

    expect(onLine.map((each) => each.id.value)).toEqual([healthy.id.value]);
    expect(warnings.map((each) => each.message)).toEqual([
      `Skipped stored pattern ${broken.id.value}, which does not load`,
    ]);
    expect(warnings[0]?.fields.patternId).toBe(broken.id.value);
    expect(warnings[0]?.fields.lineId).toBe(lineId.value);
    expect(String(warnings[0]?.fields.reason)).toContain('memory retirement');
    expect(
      (await patterns.ofLineLocked(lineId, 'skip')).map(
        (each) => each.id.value,
      ),
    ).toEqual([healthy.id.value]);
    expect(await patterns.ofWorkspace(broken.workspaceId, 'skip')).toEqual([]);
    await expect(patterns.ofLine(lineId)).rejects.toBeInstanceOf(
      InconsistentStateError,
    );
    await expect(patterns.ofLineLocked(lineId)).rejects.toBeInstanceOf(
      InconsistentStateError,
    );
    await expect(
      patterns.ofWorkspace(broken.workspaceId),
    ).rejects.toBeInstanceOf(InconsistentStateError);
    await expect(patterns.ofTeam(broken.teamId)).rejects.toBeInstanceOf(
      InconsistentStateError,
    );
    await expect(patterns.find(broken.id)).rejects.toBeInstanceOf(
      InconsistentStateError,
    );
  });

  it('skips one that does not load from a sweep of fixing patterns', async () => {
    const lineId = LineId.of(`line_${randomUUID()}`);
    const broken = found(lineId, 'ineffective-memory', randomUUID());
    await patterns.add(broken);
    await routedBeforeRevisions(broken, 'fixing');

    expect(
      (await patterns.fixing()).some((each) => each.id.equals(broken.id)),
    ).toBe(false);
    expect(warnings.map((each) => each.fields.patternId)).toContain(
      broken.id.value,
    );
  });

  it('withdraws each memory-change pattern that names no revision or retirement, open or resolved, and keeps the rest; running it again changes nothing', async () => {
    const lineId = LineId.of(`line_${randomUUID()}`);
    const resolved = found(lineId, 'ineffective-memory', randomUUID());
    const fixing = found(lineId, 'ineffective-memory', randomUUID());
    const subject = randomUUID();
    const mapped = found(lineId, 'ineffective-memory', subject);
    const healthy = found(lineId, 'hand-off-bounce', `station_${randomUUID()}`);
    const surfaced = found(lineId, 'ineffective-memory', randomUUID());

    for (const each of [resolved, fixing, mapped, healthy, surfaced]) {
      await patterns.add(each);
    }

    await routedBeforeRevisions(resolved, 'resolved');
    await routedBeforeRevisions(fixing, 'fixing');
    await database.db
      .update(pattern)
      .set({
        state: 'resolved',
        routeKind: 'memory-change',
        routeRevisionId: subject,
        routeRetirementId: `retirement_${randomUUID()}`,
        fixingSince: NOW,
      })
      .where(eq(pattern.id, mapped.id.value));

    await migrated();
    await migrated();

    const all = [resolved, fixing, mapped, healthy, surfaced].map(
      (each) => each.id,
    );

    expect(await stored(all)).toEqual(
      [mapped.id.value, healthy.id.value, surfaced.id.value].sort(),
    );
    expect(
      (await patterns.ofLine(lineId)).map((each) => each.id.value).sort(),
    ).toEqual([mapped.id.value, healthy.id.value, surfaced.id.value].sort());
    expect(warnings).toEqual([]);
  });
});

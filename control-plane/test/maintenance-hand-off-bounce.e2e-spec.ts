import { randomUUID } from 'node:crypto';

import { DetectUsagePatterns } from '@maintenance/application/services/detect-usage-patterns.service';
import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { SystemClock } from '@platform/time/system-clock';
import {
  CLOCK,
  type ClockPort,
} from '@shared-kernel/application/ports/clock.port';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { eventually } from './support/eventually';
import * as schema from './support/schema';
import { insertStations } from './support/stations';
import { type CreatedTeam, createTeam } from './support/team';

const HOUR_MS = 60 * 60 * 1000;

const DAY_MS = 24 * HOUR_MS;

interface PatternBody {
  readonly id: string;
  readonly source: string;
  readonly detector: string | null;
  readonly stationId: string | null;
  readonly type: string;
  readonly state: string;
  readonly summary: string;
  readonly seen: number;
  readonly tasks: number;
  readonly fixingSince: string | null;
  readonly route: { readonly kind: string } | null;
  readonly filesTo: string;
  readonly finding: {
    readonly proposal: string | null;
    readonly facts: readonly {
      readonly label: string;
      readonly value: string;
    }[];
    readonly examples: readonly {
      readonly runId: string;
      readonly note: string;
    }[];
  } | null;
  readonly settling: Record<string, unknown> | null;
}

interface LineBody {
  readonly patterns: readonly PatternBody[];
}

interface DetailBody {
  readonly pattern: PatternBody;
}

class ShiftedClock implements ClockPort {
  readonly #system = new SystemClock();
  #shiftMs = 0;

  now(): Date {
    return new Date(this.#system.now().getTime() + this.#shiftMs);
  }

  sleep(ms: number, cancelled?: AbortSignal): Promise<void> {
    return this.#system.sleep(ms, cancelled);
  }

  shifted(ms: number): void {
    this.#shiftMs += ms;
  }
}

const clock = new ShiftedClock();

let app: INestApplication;
let db: DrizzleDatabase;
let team: CreatedTeam;
let detection: DetectUsagePatterns;
let lineId: string;
let buildId: string;
let reviewId: string;

const ranAt = async (input: {
  taskId: string;
  stationId: string;
  beganAt: Date;
  passedTo?: string;
  sentBack?: boolean;
}): Promise<string> => {
  const runId = `run_${randomUUID()}`;
  const endedAt = new Date(input.beganAt.getTime() + 10 * 60 * 1000);
  const decidedAt = new Date(endedAt.getTime() + 60 * 1000);

  await db.insert(schema.runFact).values({
    runId,
    workspaceId: team.workspaceId.value,
    teamId: team.teamId.value,
    lineId,
    stationId: input.stationId,
    taskId: input.taskId,
    harness: 'claude-code',
    model: 'claude-sonnet-4-5',
    effort: 'medium',
    repositories: ['acme/api'],
    skills: [],
    startedAt: input.beganAt,
    endedAt,
    beganAt: input.beganAt,
    queuedMs: 0,
    runningMs: 10 * 60 * 1000,
    endedAs: 'completed',
    ending: 'completed',
    resolution: 'other',
    ran: true,
    ranAConfig: false,
    runNumber: 1,
    asked: false,
    decidingAction: input.sentBack ? 'sent-back' : null,
    decidingActionAt: input.sentBack ? decidedAt : null,
    decidingActionBy: input.sentBack ? team.owner.value : null,
    passedTo: input.passedTo ?? null,
    passedAt: input.passedTo === undefined ? null : endedAt,
    usageRecorded: true,
    dismissals: [],
    memories: {
      briefed: [],
      cut: [],
      read: [],
      recalled: [],
      delivered: [],
      cutThenRead: [],
      used: false,
    },
  });

  return runId;
};

const bounced = async (
  taskId: string,
  at: Date,
  reason: string | null,
): Promise<void> => {
  await ranAt({ taskId, stationId: buildId, beganAt: at, passedTo: reviewId });
  const sentBack = await ranAt({
    taskId,
    stationId: reviewId,
    beganAt: new Date(at.getTime() + HOUR_MS),
    sentBack: true,
  });
  await ranAt({
    taskId,
    stationId: buildId,
    beganAt: new Date(at.getTime() + 2 * HOUR_MS),
  });

  if (reason !== null) {
    await db.insert(schema.correction).values({
      id: `corr_${randomUUID()}`,
      workspaceId: team.workspaceId.value,
      teamId: team.teamId.value,
      lineId,
      stationId: reviewId,
      taskId,
      runId: sentBack,
      source: 'sent-back',
      key: `note:${randomUUID()}`,
      text: reason,
      notePosition: 1,
      authorId: team.owner.value,
      at: new Date(at.getTime() + HOUR_MS + 11 * 60 * 1000),
    });
  }
};

const handOffPattern = async (): Promise<PatternBody> => {
  const line = bodyOf<LineBody>(
    await served(app)
      .get(
        `/api/teams/${team.teamId.value}/lines/${lineId}/maintenance/patterns`,
      )
      .set(TEST_USER_HEADER, team.owner.value)
      .expect(200),
  );
  const found = line.patterns.find(
    (each) => each.detector === 'hand-off-bounce',
  );

  if (!found) {
    throw new Error('no hand-off bounce on the line');
  }

  return found;
};

const openNotices = () =>
  db
    .select()
    .from(schema.notice)
    .where(
      and(
        eq(schema.notice.teamId, team.teamId.value),
        eq(schema.notice.form, 'pattern'),
        isNull(schema.notice.resolvedAt),
      ),
    );

beforeAll(async () => {
  app = await openApp((module) =>
    module.overrideProvider(CLOCK).useValue(clock),
  );
  detection = app.get(DetectUsagePatterns);
  db = app.get(DRIZZLE);
  team = await createTeam(
    db,
    app.get(DrizzleTaskRepository),
    `bounce-${randomUUID().slice(0, 8)}`,
  );
  lineId = team.line.id.value;
  buildId = randomUUID();
  reviewId = randomUUID();
  await db
    .update(schema.station)
    .set({ position: 3 })
    .where(
      and(
        eq(schema.station.lineId, lineId),
        eq(schema.station.kind, 'completed'),
      ),
    );
  await insertStations(db, [
    {
      id: buildId,
      workspaceId: team.workspaceId.value,
      lineId,
      key: 'build',
      name: 'Implementation',
      position: 1,
      kind: 'work',
    },
    {
      id: reviewId,
      workspaceId: team.workspaceId.value,
      lineId,
      key: 'check',
      name: 'Review',
      position: 2,
      kind: 'work',
    },
  ]);
  await db
    .update(schema.line)
    .set({
      maintenance: { enabled: true, station: 'build', maxOpen: 2, file: 'ask' },
    })
    .where(eq(schema.line.id, lineId));
});

afterAll(async () => {
  await app.close();
});

describe('maintenance from hand-off bounces', () => {
  it('surfaces a pair of stations that bounces work on 3 tasks, the team takes it, and it settles 14 days later', async () => {
    const now = clock.now().getTime();
    await bounced(
      'task_a',
      new Date(now - 5 * DAY_MS),
      'The migration is missing.',
    );
    await bounced('task_b', new Date(now - 4 * DAY_MS), null);
    await bounced(
      'task_c',
      new Date(now - 3 * DAY_MS),
      'No tests for the new endpoint.',
    );

    await detection.sweep();

    const surfaced = await handOffPattern();
    expect(surfaced).toMatchObject({
      source: 'usage',
      detector: 'hand-off-bounce',
      stationId: buildId,
      type: 'process',
      state: 'surfaced',
      summary:
        'Review sent work from Implementation back on 3 tasks in the last 14 days',
      seen: 3,
      tasks: 3,
      filesTo: 'team',
      settling: null,
    });
    expect(surfaced.finding?.proposal).toBe(
      'Agree on what work from Implementation must have before Review takes it',
    );
    expect(surfaced.finding?.examples.map((each) => each.note)).toEqual([
      '“No tests for the new endpoint.”',
      '“The migration is missing.”',
      'Sent back with no reason given',
    ]);

    const notice = await eventually(async () =>
      (await openNotices()).find((each) => each.subject.endsWith(surfaced.id)),
    );
    expect(notice.headline).toBe(
      'The runs show a usage pattern: Review sent work from Implementation back on 3 tasks in the last 14 days',
    );
    expect(notice.points).toEqual([
      'Hand-off bounce',
      '3 runs',
      '3 tasks',
      'Agree on what work from Implementation must have before Review takes it',
    ]);

    const version = (
      await db
        .select({ version: schema.pattern.version })
        .from(schema.pattern)
        .where(eq(schema.pattern.id, surfaced.id))
    )[0]?.version;
    await detection.sweep();
    expect(
      (
        await db
          .select({ version: schema.pattern.version })
          .from(schema.pattern)
          .where(eq(schema.pattern.id, surfaced.id))
      )[0]?.version,
    ).toBe(version);

    const filed = bodyOf<DetailBody>(
      await served(app)
        .post(
          `/api/teams/${team.teamId.value}/maintenance/patterns/${surfaced.id}/file`,
        )
        .set(TEST_USER_HEADER, team.owner.value)
        .expect(200),
    );
    const fixedAt = Date.parse(filed.pattern.fixingSince ?? '');
    expect(filed.pattern).toMatchObject({
      state: 'fixing',
      route: { kind: 'team' },
      settling: {
        window: 'time',
        runs: 0,
        settlesAt: new Date(fixedAt + 14 * DAY_MS).toISOString(),
      },
    });
    await eventually(async () =>
      (
        await db
          .select()
          .from(schema.notice)
          .where(
            and(
              eq(schema.notice.id, notice.id),
              isNotNull(schema.notice.resolvedAt),
            ),
          )
      ).find(Boolean),
    );

    await bounced('task_d', new Date(fixedAt + HOUR_MS), 'Still no migration.');
    clock.shifted(DAY_MS);
    await detection.sweep();
    expect((await handOffPattern()).settling).toMatchObject({
      window: 'time',
      runs: 1,
    });

    clock.shifted(14 * DAY_MS);
    await detection.sweep();
    expect(await handOffPattern()).toMatchObject({
      state: 'resolved',
      settling: null,
    });
  }, 120_000);
});

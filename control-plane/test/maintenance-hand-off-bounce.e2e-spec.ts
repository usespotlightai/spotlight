import { randomUUID } from 'node:crypto';

import { DetectUsagePatterns } from '@maintenance/application/services/detect-usage-patterns.service';
import type { INestApplication } from '@nestjs/common';
import { EventDelivery } from '@platform/events/event-delivery';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { SystemClock } from '@platform/time/system-clock';
import {
  CLOCK,
  type ClockPort,
} from '@shared-kernel/application/ports/clock.port';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { eventually } from './support/eventually';
import * as schema from './support/schema';
import { insertStations } from './support/stations';
import { addedTask, type CreatedTeam, createTeam } from './support/team';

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

interface BounceLine {
  readonly team: CreatedTeam;
  readonly lineId: string;
  readonly buildId: string;
  readonly reviewId: string;
}

let app: INestApplication;
let db: DrizzleDatabase;
let tasks: DrizzleTaskRepository;
let detection: DetectUsagePatterns;
let line: BounceLine;

const ranAt = async (input: {
  on?: BounceLine;
  taskId: string;
  stationId: string;
  beganAt: Date;
  passedTo?: string;
  sentBack?: boolean;
}): Promise<string> => {
  const { team, lineId } = input.on ?? line;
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
    // Work handed on here comes back to its station, by Insights' station-success rule.
    stationOutcome: input.passedTo === undefined ? null : 'came-back',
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
  const { team, lineId, buildId, reviewId } = line;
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

const handOffPattern = async (on = line): Promise<PatternBody> => {
  const read = bodyOf<LineBody>(
    await served(app)
      .get(
        `/api/teams/${on.team.teamId.value}/lines/${on.lineId}/maintenance/patterns`,
      )
      .set(TEST_USER_HEADER, on.team.owner.value)
      .expect(200),
  );
  const found = read.patterns.find(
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
        eq(schema.notice.teamId, line.team.teamId.value),
        eq(schema.notice.form, 'pattern'),
        isNull(schema.notice.resolvedAt),
      ),
    );

const bounceLine = async (slug: string): Promise<BounceLine> => {
  const team = await createTeam(
    db,
    tasks,
    `${slug}-${randomUUID().slice(0, 8)}`,
  );
  const lineId = team.line.id.value;
  const buildId = randomUUID();
  const reviewId = randomUUID();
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

  return { team, lineId, buildId, reviewId };
};

beforeAll(async () => {
  app = await openApp((module) =>
    module.overrideProvider(CLOCK).useValue(clock),
  );
  detection = app.get(DetectUsagePatterns);
  db = app.get(DRIZZLE);
  tasks = app.get(DrizzleTaskRepository);
  line = await bounceLine('bounce');
});

afterAll(async () => {
  await app.close();
});

describe('maintenance from hand-off bounces', () => {
  it('surfaces a pair of stations that bounces work on 3 tasks to the team, and it settles 14 days later', async () => {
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
    const fixedAt = Date.parse(surfaced.fixingSince ?? '');
    expect(surfaced).toMatchObject({
      source: 'usage',
      detector: 'hand-off-bounce',
      stationId: line.buildId,
      type: 'process',
      state: 'fixing',
      route: { kind: 'team' },
      summary:
        'Review sent work from Implementation back on 3 tasks in the last 14 days',
      seen: 3,
      tasks: 3,
      filesTo: 'team',
      settling: {
        window: 'time',
        runs: 0,
        settlesAt: new Date(fixedAt + 14 * DAY_MS).toISOString(),
      },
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
    expect(notice.headline).toBe('Review sends work from Implementation back');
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

    await served(app)
      .post(
        `/api/teams/${line.team.teamId.value}/maintenance/patterns/${surfaced.id}/file`,
      )
      .set(TEST_USER_HEADER, line.team.owner.value)
      .expect(422);
    expect((await openNotices()).map((each) => each.id)).toContain(notice.id);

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
  }, 120_000);

  it('shows the team its notice again, open, when the bounces come back after it resolved, and again after a dismissal runs out', async () => {
    const pattern = await handOffPattern();
    expect(pattern.state).toBe('resolved');
    const noticeOf = async () =>
      (await openNotices()).find((each) => each.subject.endsWith(pattern.id));
    expect(await noticeOf()).toBeUndefined();

    const bouncedAgain = async (prefix: string) => {
      const now = clock.now().getTime();

      for (const days of [3, 2, 1]) {
        await bounced(
          `${prefix}_${days}`,
          new Date(now - days * DAY_MS),
          'The migration is missing again.',
        );
      }
    };

    await bouncedAgain('task_back');
    await detection.sweep();

    expect(await handOffPattern()).toMatchObject({
      state: 'fixing',
      route: { kind: 'team' },
    });
    const reopened = await eventually(noticeOf);
    expect(reopened.resolvedAt).toBeNull();
    expect(reopened).toMatchObject({
      headline: 'Review sends work from Implementation back',
      link: `insights?tab=patterns&pattern=${pattern.id}`,
      linkLabel: 'Open the pattern',
    });
    expect(reopened.points).toContain('Hand-off bounce');

    await served(app)
      .post(
        `/api/teams/${line.team.teamId.value}/maintenance/patterns/${pattern.id}/dismiss`,
      )
      .set(TEST_USER_HEADER, line.team.owner.value)
      .expect(200);
    expect((await handOffPattern()).state).toBe('dismissed');
    await eventually(async () =>
      (await noticeOf()) === undefined ? true : undefined,
    );

    clock.shifted(91 * DAY_MS);
    await bouncedAgain('task_return');
    await detection.sweep();

    expect(await handOffPattern()).toMatchObject({
      state: 'fixing',
      route: { kind: 'team' },
    });
    const returned = await eventually(noticeOf);
    expect(returned.id).toBe(reopened.id);
    expect(returned.resolvedAt).toBeNull();
    expect(returned).toMatchObject({
      headline: 'Review sends work from Implementation back',
      link: `insights?tab=patterns&pattern=${pattern.id}`,
    });
    expect(returned.createdAt.getTime()).toBeGreaterThan(
      reopened.createdAt.getTime(),
    );
  }, 120_000);

  it('surfaces a pair whose next station passes work back itself on 3 tasks, quoting its hand-over notes', async () => {
    const agents = await bounceLine('agents');
    const now = clock.now().getTime();
    const notes = [
      'The migration test times out, so I pass this back to Implementation.',
      null,
      'The branch does not merge into main any more.',
    ];

    const passedBackOn: { task: Task; note: string | null }[] = [];

    for (const note of notes) {
      passedBackOn.push({ task: await addedTask(tasks, agents.team), note });
    }

    // Insights projects a task's runs again once it hears the task was opened, and drops the ones written below, which have no run record.
    await app.get(EventDelivery).drain();

    for (const [index, { task, note }] of passedBackOn.entries()) {
      const at = now - (5 - index) * DAY_MS;
      await ranAt({
        on: agents,
        taskId: task.id.value,
        stationId: agents.buildId,
        beganAt: new Date(at),
        passedTo: agents.reviewId,
      });
      const passedBack = await ranAt({
        on: agents,
        taskId: task.id.value,
        stationId: agents.reviewId,
        beganAt: new Date(at + HOUR_MS),
        passedTo: agents.buildId,
      });

      if (note !== null) {
        await db.insert(schema.taskNote).values({
          taskId: task.id.value,
          position: task.notes.length,
          stationId: agents.reviewId,
          body: note,
          at: new Date(at + HOUR_MS + 10 * 60 * 1000),
          runId: passedBack,
          kind: 'passed',
        });
      }
    }

    await detection.sweep();

    const surfaced = await handOffPattern(agents);
    expect(surfaced).toMatchObject({
      detector: 'hand-off-bounce',
      stationId: agents.buildId,
      state: 'fixing',
      summary:
        'Review sent work from Implementation back on 3 tasks in the last 14 days',
      seen: 3,
      tasks: 3,
    });
    expect(surfaced.finding?.examples.map((each) => each.note)).toEqual([
      '“The branch does not merge into main any more.”',
      '“The migration test times out, so I pass this back to Implementation.”',
      'Sent back with no reason given',
    ]);
  }, 120_000);
});

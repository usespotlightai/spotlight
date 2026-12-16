import { randomUUID } from 'node:crypto';

import {
  ROUTES,
  type RoutesPort,
  type SearchRoute,
} from '@maintenance/application/ports/routes.port';
import { DetectUsagePatterns } from '@maintenance/application/services/detect-usage-patterns.service';
import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { SystemClock } from '@platform/time/system-clock';
import {
  CLOCK,
  type ClockPort,
} from '@shared-kernel/application/ports/clock.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  followThroughPaused,
  openApp,
  served,
  TEST_USER_HEADER,
} from './support/app';
import { bodyOf } from './support/body';
import { changeJudgedInconclusive } from './support/change-verdicts';
import { eventually } from './support/eventually';
import * as schema from './support/schema';
import { SearchProgresses } from './support/search-progresses';
import { insertStations } from './support/stations';
import { type CreatedTeam, createTeam } from './support/team';

const HOUR_MS = 60 * 60 * 1000;

const FOUND_CONFIG = 'a'.repeat(64);

const NEW_CONFIG = 'b'.repeat(64);

const LATER_CONFIG = 'c'.repeat(64);

interface FindingBody {
  readonly facts: readonly { readonly label: string; readonly value: string }[];
  readonly examples: readonly { readonly runId: string }[];
}

interface PatternBody {
  readonly id: string;
  readonly source: string;
  readonly detector: string | null;
  readonly stationId: string | null;
  readonly state: string;
  readonly summary: string;
  readonly seen: number;
  readonly tasks: number;
  readonly fixingSince: string | null;
  readonly route: { readonly kind: string } | null;
  readonly finding: FindingBody | null;
  readonly settling: {
    readonly runs: number;
    readonly needs: number;
    readonly waitingFor: string;
    readonly everyRunCountsAt: string;
  } | null;
}

interface LineBody {
  readonly patterns: readonly PatternBody[];
}

interface DetailBody {
  readonly source: string;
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

const searches: SearchRoute[] = [];

const progresses = new SearchProgresses();

const routes: RoutesPort = {
  search: async (route) => {
    searches.push(route);
    return { outcome: 'requested' };
  },
  remember: async () => randomUUID(),
  retire: async () => ({ outcome: 'proposed', retirementId: 'upkeep_1' }),
  revert: async () => ({ outcome: 'proposed' }),
  progress: async () => progresses.progress(),
  withdraw: async () => undefined,
};

let app: INestApplication;
let db: DrizzleDatabase;
let team: CreatedTeam;
let detection: DetectUsagePatterns;
let lineId: string;
let stationId: string;

const ranAt = async (input: {
  cost: number;
  beganAt: Date;
  taskId: string;
  config: string;
  at?: string;
  handedOnTo?: string;
}): Promise<void> => {
  const endedAt = new Date(input.beganAt.getTime() + 10 * 60 * 1000);
  const handedOn = input.handedOnTo !== undefined;

  await db.insert(schema.runFact).values({
    runId: `run_${randomUUID()}`,
    workspaceId: team.workspaceId.value,
    teamId: team.teamId.value,
    lineId,
    stationId: input.at ?? stationId,
    taskId: input.taskId,
    harness: 'claude-code',
    model: 'claude-sonnet-4-5',
    effort: 'medium',
    repositories: ['acme/api'],
    skills: [],
    fingerprint: input.config,
    agentFingerprint: input.config,
    startedAt: input.beganAt,
    endedAt,
    beganAt: input.beganAt,
    queuedMs: 0,
    runningMs: 10 * 60 * 1000,
    endedAs: 'completed',
    ending: 'completed',
    resolution: handedOn ? 'moved-on' : 'other',
    ran: true,
    ranAConfig: false,
    runNumber: 1,
    asked: false,
    decidingAction: handedOn ? null : 'accepted',
    decidingActionAt: handedOn ? null : endedAt,
    decidingActionBy: handedOn ? null : team.owner.value,
    passedTo: input.handedOnTo ?? null,
    passedAt: handedOn ? endedAt : null,
    usageRecorded: true,
    steps: 40,
    errors: 0,
    changedLines: 12,
    harnessCost: input.cost,
    harnessCurrency: 'USD',
    inputTokens: 12_000,
    outputTokens: 800,
    cacheReadTokens: 40_000,
    cacheWriteTokens: 2_000,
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
};

const ran = async (
  count: number,
  cost: number,
  startedAt: (index: number) => Date,
  config = FOUND_CONFIG,
): Promise<void> => {
  for (let index = 0; index < count; index += 1) {
    await ranAt({
      cost,
      beganAt: startedAt(index),
      taskId: `task_${index % 4}`,
      config,
    });
  }
};

const linePatterns = async (): Promise<LineBody> =>
  bodyOf<LineBody>(
    await served(app)
      .get(
        `/api/teams/${team.teamId.value}/lines/${lineId}/maintenance/patterns`,
      )
      .set(TEST_USER_HEADER, team.owner.value)
      .expect(200),
  );

const usagePattern = async (): Promise<PatternBody> => {
  const found = (await linePatterns()).patterns.find(
    (each) => each.source === 'usage',
  );

  if (!found) {
    throw new Error('no usage pattern on the line');
  }

  return found;
};

const versionOf = async (patternId: string): Promise<number | undefined> =>
  firstOf(
    await db
      .select({ version: schema.pattern.version })
      .from(schema.pattern)
      .where(eq(schema.pattern.id, patternId)),
  )?.version;

beforeAll(async () => {
  app = await openApp((module) =>
    module
      .overrideProvider(ROUTES)
      .useValue(routes)
      .overrideProvider(CLOCK)
      .useValue(clock),
  );
  followThroughPaused(app);
  detection = app.get(DetectUsagePatterns);
  db = app.get(DRIZZLE);
  team = await createTeam(
    db,
    app.get(DrizzleTaskRepository),
    `usage-${randomUUID().slice(0, 8)}`,
  );
  lineId = team.line.id.value;
  stationId = randomUUID();
  await db
    .update(schema.station)
    .set({ position: 2 })
    .where(
      and(
        eq(schema.station.lineId, lineId),
        eq(schema.station.kind, 'completed'),
      ),
    );
  await insertStations(db, {
    id: stationId,
    workspaceId: team.workspaceId.value,
    lineId,
    key: 'build',
    name: 'Implementation',
    position: 1,
    kind: 'work',
  });
});

afterAll(async () => {
  await app.close();
});

const filedNow = async (patternId: string): Promise<DetailBody> =>
  bodyOf<DetailBody>(
    await served(app)
      .post(
        `/api/teams/${team.teamId.value}/maintenance/patterns/${patternId}/file`,
      )
      .set(TEST_USER_HEADER, team.owner.value)
      .expect(200),
  );

const DAY_MS = 24 * HOUR_MS;

describe('maintenance from usage', () => {
  it('surfaces a station that costs twice its baseline, files it to a station search and settles once the cost is back under', async () => {
    const now = clock.now().getTime();
    await ran(30, 0.32, (index) => new Date(now - (400 - index) * HOUR_MS));
    await ran(10, 0.84, (index) => new Date(now - (20 - index) * HOUR_MS));

    await detection.sweep();

    const surfaced = await usagePattern();
    expect(surfaced).toMatchObject({
      source: 'usage',
      detector: 'cost-outlier',
      stationId,
      state: 'surfaced',
      summary:
        'Implementation costs $0.84 per successful run, 2.6× its baseline of $0.32',
      seen: 10,
      tasks: 4,
      settling: null,
    });
    expect(surfaced.finding?.facts).toContainEqual({
      label: 'Cache read tokens',
      value: '40k per run',
    });
    expect(surfaced.finding?.examples).toHaveLength(3);

    const notice = await eventually(async () =>
      (
        await db
          .select()
          .from(schema.notice)
          .where(
            and(
              eq(schema.notice.teamId, team.teamId.value),
              eq(schema.notice.form, 'pattern'),
              isNull(schema.notice.resolvedAt),
            ),
          )
      ).find(Boolean),
    );
    expect(notice.headline).toBe(
      'Implementation runs cost 2.6 times their baseline',
    );

    const version = await versionOf(surfaced.id);
    await detection.sweep();
    expect(await versionOf(surfaced.id)).toBe(version);

    const detail = bodyOf<DetailBody>(
      await served(app)
        .get(
          `/api/teams/${team.teamId.value}/maintenance/patterns/${surfaced.id}`,
        )
        .set(TEST_USER_HEADER, team.owner.value)
        .expect(200),
    );
    expect(detail).toMatchObject({ source: 'usage' });
    expect(detail).not.toHaveProperty('corrections');

    expect((await filedNow(surfaced.id)).pattern).toMatchObject({
      state: 'fixing',
      fixingSince: null,
      settling: null,
    });
    await progresses.merged(app, team.workspaceId, clock.now());
    const filed = await usagePattern();
    const fixedAt = Date.parse(filed.fixingSince ?? '');
    expect(filed).toMatchObject({
      state: 'fixing',
      route: { kind: 'search' },
      settling: {
        runs: 0,
        needs: 10,
        waitingFor: 'runs-on-new-config',
        everyRunCountsAt: new Date(fixedAt + 14 * DAY_MS).toISOString(),
      },
    });
    const [search] = searches;
    expect(searches).toHaveLength(1);
    expect(search.stationId).toEqual(StationId.of(stationId));
    expect(search.hypothesis).toContain(
      'Find a station config that brings it under 0.64 USD per successful run.\n\nWhat the runs show:\n- Cost per successful run: $0.84 over the last 10 runs',
    );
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

    const minutesAfter = (from: number, minutes: number) =>
      new Date(from + minutes * 60_000);
    await ran(10, 0.3, (index) => minutesAfter(fixedAt, index + 1));
    await detection.sweep();
    expect((await usagePattern()).settling).toMatchObject({
      runs: 0,
      waitingFor: 'runs-on-new-config',
    });

    await ran(9, 0.3, (index) => minutesAfter(fixedAt, index + 11), NEW_CONFIG);
    await detection.sweep();
    expect((await usagePattern()).settling).toMatchObject({
      runs: 9,
      waitingFor: 'runs-on-new-config',
    });

    await ran(1, 0.3, () => minutesAfter(fixedAt, 20), NEW_CONFIG);
    await detection.sweep();
    expect((await usagePattern()).state).toBe('resolved');

    await ran(
      10,
      1.5,
      (index) => minutesAfter(fixedAt, index + 21),
      NEW_CONFIG,
    );
    await detection.sweep();
    // The runs after the fix are left to the verdict on its search's change (DOP-25).
    const held = await usagePattern();
    expect(held.state).toBe('resolved');

    await changeJudgedInconclusive(app, held.id, clock.now());
    await detection.sweep();
    const reopened = await usagePattern();
    expect(reopened).toMatchObject({ state: 'surfaced', route: null });
    expect(reopened.summary).toContain('$1.50 per successful run');

    clock.shifted(HOUR_MS);
    await filedNow(reopened.id);
    await progresses.merged(app, team.workspaceId, clock.now());
    const fixedAgain = Date.parse((await usagePattern()).fixingSince ?? '');
    await ran(
      10,
      0.3,
      (index) => minutesAfter(fixedAgain, index + 1),
      NEW_CONFIG,
    );
    await detection.sweep();
    expect((await usagePattern()).settling).toMatchObject({
      runs: 0,
      waitingFor: 'runs-on-new-config',
    });

    // Runs on the config it was found on never count after a config change, however long after the merge (R11-P3-50).
    clock.shifted(15 * DAY_MS);
    await detection.sweep();
    expect((await usagePattern()).settling).toMatchObject({
      runs: 0,
      waitingFor: 'runs-on-new-config',
    });

    await ran(
      10,
      0.3,
      (index) => minutesAfter(fixedAgain, index + 11),
      LATER_CONFIG,
    );
    await detection.sweep();
    expect((await usagePattern()).state).toBe('resolved');
  }, 120_000);

  it('measures a station that hands its work on by the runs it handed on, and finds its cost tripling (R11-P3-24)', async () => {
    const handsOn = randomUUID();
    const review = randomUUID();
    await db
      .update(schema.station)
      .set({ position: 3 })
      .where(
        and(
          eq(schema.station.lineId, lineId),
          eq(schema.station.kind, 'completed'),
        ),
      );
    await insertStations(db, {
      id: handsOn,
      workspaceId: team.workspaceId.value,
      lineId,
      key: 'implement',
      name: 'Hand-on Implementation',
      position: 2,
      kind: 'work',
    });
    const now = clock.now().getTime();
    const handedOn = async (
      count: number,
      cost: number,
      hoursAgo: (index: number) => number,
      config: string,
    ) => {
      for (let index = 0; index < count; index += 1) {
        await ranAt({
          cost,
          beganAt: new Date(now - hoursAgo(index) * HOUR_MS),
          taskId: `handed_${index % 5}`,
          config,
          at: handsOn,
          handedOnTo: review,
        });
      }
    };
    await handedOn(56, 0.166, (index) => 300 - index, FOUND_CONFIG);
    await handedOn(34, 0.499, (index) => 40 - index, NEW_CONFIG);

    await detection.sweep();

    const found = (await linePatterns()).patterns.find(
      (each) => each.source === 'usage' && each.stationId === handsOn,
    );
    expect(found).toMatchObject({
      detector: 'cost-outlier',
      state: 'surfaced',
      summary:
        'Hand-on Implementation costs $0.50 per successful run, 3.0× its baseline of $0.17',
    });
  }, 120_000);
});

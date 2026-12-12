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
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { changeJudgedInconclusive } from './support/change-verdicts';
import * as schema from './support/schema';
import { SearchProgresses } from './support/search-progresses';
import { insertStations } from './support/stations';
import { type CreatedTeam, createTeam } from './support/team';

const HOUR_MS = 60 * 60 * 1000;

const WINDOW = 200_000;

const FOUND_CONFIG = 'a'.repeat(64);

const NEW_CONFIG = 'b'.repeat(64);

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

interface Place {
  readonly team: CreatedTeam;
  readonly lineId: string;
  readonly stationId: string;
}

// A line with one work station, so maintenance runs on it by default.
const placed = async (name: string): Promise<Place> => {
  const made = await createTeam(
    db,
    app.get(DrizzleTaskRepository),
    `context-pressure-${randomUUID().slice(0, 8)}`,
  );
  const line = made.line.id.value;
  const station = randomUUID();
  await db
    .update(schema.station)
    .set({ position: 2 })
    .where(
      and(
        eq(schema.station.lineId, line),
        eq(schema.station.kind, 'completed'),
      ),
    );
  await insertStations(db, {
    id: station,
    workspaceId: made.workspaceId.value,
    lineId: line,
    key: 'build',
    name,
    position: 1,
    kind: 'work',
  });

  return { team: made, lineId: line, stationId: station };
};

interface Ran {
  readonly beganAt: Date;
  readonly taskId: string;
  readonly config: string;
  readonly context: number | null;
  readonly overflowed: boolean;
  readonly place: Place;
}

const ranAt = async (input: Ran): Promise<void> => {
  const endedAt = new Date(input.beganAt.getTime() + 10 * 60 * 1000);

  await db.insert(schema.runFact).values({
    runId: `run_${randomUUID()}`,
    workspaceId: input.place.team.workspaceId.value,
    teamId: input.place.team.teamId.value,
    lineId: input.place.lineId,
    stationId: input.place.stationId,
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
    endedAs: input.overflowed ? 'failed' : 'completed',
    ending: input.overflowed ? 'failed' : 'completed',
    resolution: input.overflowed ? 'failed' : 'other',
    failure: input.overflowed ? 'exited' : null,
    ran: true,
    ranAConfig: false,
    runNumber: 1,
    asked: false,
    decidingAction: input.overflowed ? null : 'accepted',
    decidingActionAt: input.overflowed ? null : endedAt,
    decidingActionBy: input.overflowed ? null : input.place.team.owner.value,
    usageRecorded: true,
    steps: 40,
    errors: 0,
    changedLines: 12,
    contextTokens: input.context,
    contextWindow: input.context === null ? null : WINDOW,
    contextOverflowed: input.overflowed,
    harnessCost: 0.32,
    harnessCurrency: 'USD',
    inputTokens: 12_000,
    outputTokens: 800,
    cacheReadTokens: 40_000,
    cacheWriteTokens: 2_000,
    tools: { servers: [], skillsRead: [] },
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
  startedAt: (index: number) => Date,
  run: Partial<Omit<Ran, 'beganAt' | 'taskId'>> = {},
): Promise<void> => {
  for (let index = 0; index < count; index += 1) {
    await ranAt({
      beganAt: startedAt(index),
      taskId: `task_${index % 4}`,
      config: FOUND_CONFIG,
      context: 100_000,
      overflowed: false,
      place: { team, lineId, stationId },
      ...run,
    });
  }
};

const linePatterns = async (
  place: Place = { team, lineId, stationId },
): Promise<LineBody> =>
  bodyOf<LineBody>(
    await served(app)
      .get(
        `/api/teams/${place.team.teamId.value}/lines/${place.lineId}/maintenance/patterns`,
      )
      .set(TEST_USER_HEADER, place.team.owner.value)
      .expect(200),
  );

const usagePattern = async (place?: Place): Promise<PatternBody> => {
  const found = (await linePatterns(place)).patterns.find(
    (each) => each.source === 'usage',
  );

  if (!found) {
    throw new Error('no context pressure pattern on the line');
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
  detection = app.get(DetectUsagePatterns);
  db = app.get(DRIZZLE);
  ({ team, lineId, stationId } = await placed('Implementation'));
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

describe('maintenance from context pressure', () => {
  it('surfaces a station whose runs fill the context window, files it to a station search, settles when few runs after the fix do, and opens again when most do', async () => {
    const now = clock.now().getTime();
    const hoursAgo = (hours: number) => new Date(now - hours * HOUR_MS);
    await ran(3, (index) => hoursAgo(30 - index));
    await ran(7, (index) => hoursAgo(20 - index * 2), { context: 180_000 });
    await ran(2, (index) => hoursAgo(19 - index * 2), { context: null });

    await detection.sweep();

    const surfaced = await usagePattern();
    expect(surfaced).toMatchObject({
      source: 'usage',
      detector: 'context-pressure',
      stationId,
      state: 'surfaced',
      summary:
        'Implementation used 60% or more of the context window on 7 of the last 10 runs, with a median of 90%',
      seen: 10,
      tasks: 4,
      settling: null,
    });

    const version = await versionOf(surfaced.id);
    await detection.sweep();
    expect(await versionOf(surfaced.id)).toBe(version);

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
      settling: { runs: 0, needs: 10, waitingFor: 'runs-on-new-config' },
    });
    const [search] = searches;
    expect(searches).toHaveLength(1);
    expect(search.stationId).toEqual(StationId.of(stationId));
    expect(search.hypothesis).toContain(
      'Find a station config that brings it under 50 percent of runs over 60% of the context window.\n\nWhat the runs show:\n- Runs over 60% of the context window: 7 of 10\n- Median context use: 90%\n- Highest context use: 90%, 180k of 200k tokens\n- Context window: 200k tokens\n- Model: claude-sonnet-4-5',
    );

    const minutesAfter = (from: number, minutes: number) =>
      new Date(from + minutes * 60_000);
    await ran(9, (index) => minutesAfter(fixedAt, index + 1), {
      config: NEW_CONFIG,
    });
    await ran(4, (index) => minutesAfter(fixedAt, index + 20), {
      context: 190_000,
    });
    await detection.sweep();
    expect((await usagePattern()).settling).toMatchObject({
      runs: 9,
      waitingFor: 'runs-on-new-config',
    });

    await ran(1, () => minutesAfter(fixedAt, 30), {
      config: NEW_CONFIG,
      context: 190_000,
    });
    await detection.sweep();
    expect((await usagePattern()).state).toBe('resolved');

    await ran(10, (index) => minutesAfter(fixedAt, index + 40), {
      config: NEW_CONFIG,
      context: 190_000,
    });
    await detection.sweep();
    // The runs after the fix are left to the verdict on its search's change (DOP-25).
    const held = await usagePattern();
    expect(held.state).toBe('resolved');

    await changeJudgedInconclusive(app, held.id, clock.now());
    await detection.sweep();
    expect(await usagePattern()).toMatchObject({
      state: 'surfaced',
      route: null,
      seen: 10,
      summary:
        'Implementation used 60% or more of the context window on 10 of the last 10 runs, with a median of 95%',
    });
  }, 120_000);

  it('counts runs that overflowed their context window as full, though nobody labelled them and some overflowed before any reading', async () => {
    const heavy = await placed('Heavy');
    const now = clock.now().getTime();
    const hoursAgo = (hours: number) => new Date(now - hours * HOUR_MS);
    await ran(2, (index) => hoursAgo(12 - index), {
      place: heavy,
      context: 70_000,
    });
    await ran(5, (index) => hoursAgo(10 - index), {
      place: heavy,
      context: 145_900,
      overflowed: true,
    });
    await ran(2, (index) => hoursAgo(5 - index), {
      place: heavy,
      context: null,
      overflowed: true,
    });

    await detection.sweep();

    expect(await usagePattern(heavy)).toMatchObject({
      detector: 'context-pressure',
      state: 'surfaced',
      summary:
        'Heavy used 60% or more of the context window on 7 of the last 9 runs (7 overflowed it), with a median of 100%',
      seen: 9,
    });
  }, 60_000);
});

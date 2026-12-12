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
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { aDispatch } from './support/runs';
import * as schema from './support/schema';
import { SearchProgresses } from './support/search-progresses';
import { insertStations } from './support/stations';
import { type CreatedTeam, createTeam } from './support/team';

const HOUR_MS = 60 * 60 * 1000;

const TOOL = 'checks';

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
let reviewStationId: string;

interface Ran {
  readonly beganAt: Date;
  readonly taskId: string;
  readonly stationId: string;
  readonly config: string;
  readonly tools: readonly string[];
  readonly used: readonly string[];
}

const configOf = (tools: readonly string[]) => ({
  prompt: 'Implement the task.',
  harness: 'claude-code',
  model: 'claude-sonnet-4-5',
  effort: 'medium',
  profile: null,
  image: null,
  repositories: [{ name: 'api', setup: null }],
  skills: [],
  tools: [...tools],
  decisions: false,
  memories: false,
  memoryFiles: [],
});

const ranAt = async (input: Ran): Promise<void> => {
  const runId = `run_${randomUUID()}`;
  const endedAt = new Date(input.beganAt.getTime() + 10 * 60 * 1000);

  await db.insert(schema.dispatch).values(
    aDispatch({
      runId,
      workspaceId: team.workspaceId.value,
      teamId: team.teamId.value,
      taskId: input.taskId,
      stationId: input.stationId,
      fingerprint: input.config,
      config: configOf(input.tools),
      orderedAt: input.beganAt,
      endedAt,
    }),
  );

  for (const [index, tool] of input.used.entries()) {
    await db.insert(schema.toolUse).values({
      useId: `use_${randomUUID()}`,
      runId,
      attempt: 1,
      tool,
      inputs: {},
      output: '{}',
      failed: false,
      actingAs: null,
      at: new Date(input.beganAt.getTime() + (index + 1) * 1000),
    });
  }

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
    fingerprint: input.config,
    agentFingerprint: input.config,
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
    decidingAction: 'accepted',
    decidingActionAt: endedAt,
    decidingActionBy: team.owner.value,
    usageRecorded: true,
    steps: 40,
    errors: 0,
    changedLines: 12,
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
      stationId,
      config: FOUND_CONFIG,
      tools: [TOOL],
      used: ['pull-request', 'open-tasks'],
      ...run,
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
    throw new Error('no unused tool pattern on the line');
  }

  return found;
};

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
  team = await createTeam(
    db,
    app.get(DrizzleTaskRepository),
    `unused-tool-${randomUUID().slice(0, 8)}`,
  );
  lineId = team.line.id.value;
  stationId = randomUUID();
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
    id: stationId,
    workspaceId: team.workspaceId.value,
    lineId,
    key: 'build',
    name: 'Implementation',
    position: 1,
    kind: 'work',
  });
  reviewStationId = randomUUID();
  await insertStations(db, {
    id: reviewStationId,
    workspaceId: team.workspaceId.value,
    lineId,
    key: 'code-review',
    name: 'Code Review',
    position: 2,
    kind: 'work',
  });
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

describe('maintenance from an unused tool', () => {
  it('surfaces a tool no run of the station calls while another station calls it, files it to a station search, and settles once it is removed', async () => {
    const now = clock.now().getTime();
    await ran(20, (index) => new Date(now - 8 * DAY_MS - index * HOUR_MS));
    await ran(29, (index) => new Date(now - (60 - index) * HOUR_MS));
    await ran(20, (index) => new Date(now - (59.5 - index) * HOUR_MS), {
      stationId: reviewStationId,
      used: [TOOL, TOOL],
    });

    await detection.sweep();

    expect(
      (await linePatterns()).patterns.filter((each) => each.source === 'usage'),
    ).toEqual([]);

    await ran(5, (index) => new Date(now - (31 - index) * HOUR_MS));
    await detection.sweep();

    const surfaced = await usagePattern();
    expect(surfaced).toMatchObject({
      source: 'usage',
      detector: 'unused-skill',
      stationId,
      state: 'surfaced',
      summary:
        'Implementation had the tool checks on 34 runs in a row, and it ran in none of them (a call that was denied does not count)',
      seen: 34,
      tasks: 4,
      settling: null,
    });
    expect(
      (await linePatterns()).patterns.filter((each) => each.source === 'usage'),
    ).toHaveLength(1);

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
      settling: { runs: 0, needs: 30, waitingFor: 'runs-on-new-config' },
    });
    const [search] = searches;
    expect(search.stationId).toEqual(StationId.of(stationId));
    expect(search.hypothesis).toContain(
      'it ran in none of them (a call that was denied does not count). Try the station config without the tool checks.\n\nWhat the runs show:\n- Tool: checks\n- Runs with the tool: 34\n- Runs where it ran: 0 of 34',
    );

    const minutesAfter = (from: number, minutes: number) =>
      new Date(from + minutes * 60_000);
    await ran(1, () => minutesAfter(fixedAt, 10), {
      config: NEW_CONFIG,
      tools: [],
    });
    await detection.sweep();
    expect((await usagePattern()).state).toBe('resolved');
  }, 120_000);
});

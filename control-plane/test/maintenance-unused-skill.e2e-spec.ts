import { randomUUID } from 'node:crypto';

import {
  ROUTES,
  type RoutesPort,
  type SearchRoute,
} from '@maintenance/application/ports/routes.port';
import { DetectUsagePatterns } from '@maintenance/application/services/detect-usage-patterns.service';
import { FollowThrough } from '@maintenance/application/services/follow-through.service';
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
import { and, eq, isNull, like } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  followThroughPaused,
  openApp,
  served,
  TEST_USER_HEADER,
} from './support/app';
import { bodyOf } from './support/body';
import { eventually } from './support/eventually';
import * as schema from './support/schema';
import { SearchProgresses } from './support/search-progresses';
import { insertStations } from './support/stations';
import { type CreatedTeam, createTeam } from './support/team';

const HOUR_MS = 60 * 60 * 1000;

const SKILL = 'our-migrations';

const FOUND_CONFIG = 'a'.repeat(64);

const NEW_CONFIG = 'b'.repeat(64);

const LATER_CONFIG = 'c'.repeat(64);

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
  readonly searchEnd: { readonly reason: string } | null;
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

const ENDED_BECAUSE =
  'Spotlight did not replay the candidate: the search reached its ceiling first.';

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

interface Ran {
  readonly beganAt: Date;
  readonly taskId: string;
  readonly config: string;
  readonly skills: readonly string[];
  readonly read: readonly string[] | null;
  readonly priced: boolean;
}

const ranAt = async (input: Ran): Promise<void> => {
  const endedAt = new Date(input.beganAt.getTime() + 10 * 60 * 1000);

  await db.insert(schema.runFact).values({
    runId: `run_${randomUUID()}`,
    workspaceId: team.workspaceId.value,
    teamId: team.teamId.value,
    lineId,
    stationId,
    taskId: input.taskId,
    harness: 'claude-code',
    model: 'claude-sonnet-4-5',
    effort: 'medium',
    repositories: ['acme/api'],
    skills: [...input.skills],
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
    harnessCost: input.priced ? 0.32 : null,
    harnessCurrency: input.priced ? 'USD' : null,
    inputTokens: 12_000,
    outputTokens: 800,
    cacheReadTokens: 40_000,
    cacheWriteTokens: 2_000,
    tools:
      input.read === null ? null : { servers: [], skillsRead: [...input.read] },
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
      skills: [SKILL],
      read: [],
      priced: true,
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
    throw new Error('no unused skill pattern on the line');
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
    `unused-skill-${randomUUID().slice(0, 8)}`,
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

describe('maintenance from an unused skill', () => {
  it('surfaces a skill no run reads, files it to a station search, waits for the team again when the search ends without a change, settles once it is removed, and opens again when runs have it unread', async () => {
    const now = clock.now().getTime();
    await ran(17, (index) => new Date(now - (100 - index * 2) * HOUR_MS));
    await ran(17, (index) => new Date(now - (99 - index * 2) * HOUR_MS), {
      priced: false,
    });
    await ran(40, (index) => new Date(now - (100.5 - index * 0.85) * HOUR_MS), {
      read: null,
    });

    await detection.sweep();

    const surfaced = await usagePattern();
    expect(surfaced).toMatchObject({
      source: 'usage',
      detector: 'unused-skill',
      stationId,
      state: 'surfaced',
      summary:
        'Implementation had the skill our-migrations on 34 runs in a row, and none of them read it',
      seen: 34,
      tasks: 4,
      settling: null,
    });

    const version = await versionOf(surfaced.id);
    await detection.sweep();
    expect(await versionOf(surfaced.id)).toBe(version);

    const following = app.get(FollowThrough);
    expect((await filedNow(surfaced.id)).pattern).toMatchObject({
      state: 'fixing',
      route: { kind: 'search' },
    });
    await following.searchSettled(team.workspaceId);
    expect((await usagePattern()).state).toBe('fixing');

    progresses.set({
      state: 'ended',
      reason: ENDED_BECAUSE,
      waitsFor: 'team',
      comparedOn: null,
      handOver: null,
    });
    await following.searchSettled(team.workspaceId);
    expect(await usagePattern()).toMatchObject({
      state: 'surfaced',
      route: null,
      fixingSince: null,
      settling: null,
      searchEnd: { reason: ENDED_BECAUSE },
    });
    const notice = await eventually(async () =>
      firstOf(
        await db
          .select()
          .from(schema.notice)
          .where(
            and(
              eq(schema.notice.teamId, team.teamId.value),
              like(
                schema.notice.subject,
                `pattern ${surfaced.id} search ended %`,
              ),
              isNull(schema.notice.resolvedAt),
            ),
          ),
      ),
    );
    expect(notice).toMatchObject({
      headline:
        'The search of the Implementation station for a pattern ended without a config change',
    });
    expect(notice.points).toEqual([
      ENDED_BECAUSE,
      'Nothing fixes the pattern now. Change the station config by hand if it needs a fix, then dismiss the pattern.',
    ]);

    progresses.set({ state: 'searching' });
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
      searchEnd: null,
      settling: { runs: 0, needs: 30, waitingFor: 'runs-on-new-config' },
    });
    const search = searches[1];
    expect(searches).toHaveLength(2);
    expect(search.stationId).toEqual(StationId.of(stationId));
    expect(search.hypothesis).toContain(
      'none of them read it. Try the station config without the skill our-migrations.\n\nWhat the runs show:\n- Skill: our-migrations\n- Runs with the skill: 34\n- Runs that read it: 0 of 34',
    );

    const minutesAfter = (from: number, minutes: number) =>
      new Date(from + minutes * 60_000);
    await ran(5, (index) => minutesAfter(fixedAt, index + 1));
    await detection.sweep();
    expect((await usagePattern()).settling).toMatchObject({
      runs: 0,
      waitingFor: 'runs-on-new-config',
    });

    await ran(1, () => minutesAfter(fixedAt, 10), {
      config: NEW_CONFIG,
      skills: [],
    });
    await detection.sweep();
    expect((await usagePattern()).state).toBe('resolved');

    await ran(30, (index) => minutesAfter(fixedAt, index + 11), {
      config: NEW_CONFIG,
    });
    await detection.sweep();
    const reopened = await usagePattern();
    expect(reopened).toMatchObject({
      state: 'surfaced',
      route: null,
      seen: 30,
    });

    clock.shifted(HOUR_MS);
    await filedNow(reopened.id);
    await progresses.merged(app, team.workspaceId, clock.now());
    const fixedAgain = Date.parse((await usagePattern()).fixingSince ?? '');
    await ran(29, (index) => minutesAfter(fixedAgain, index + 1), {
      config: NEW_CONFIG,
    });
    // Runs on the config it was found on never count after a config change, however long after the merge (R11-P3-50).
    clock.shifted(14 * DAY_MS);
    await detection.sweep();
    expect((await usagePattern()).settling).toMatchObject({
      runs: 0,
      waitingFor: 'runs-on-new-config',
    });

    await ran(29, (index) => minutesAfter(fixedAgain, index + 31), {
      config: LATER_CONFIG,
    });
    await detection.sweep();
    expect((await usagePattern()).settling).toMatchObject({
      runs: 29,
      waitingFor: 'runs-on-new-config',
    });

    await ran(1, () => minutesAfter(fixedAgain, 70), {
      config: LATER_CONFIG,
      read: [SKILL],
    });
    await detection.sweep();
    expect((await usagePattern()).state).toBe('resolved');
  }, 120_000);
});

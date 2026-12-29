import { randomUUID } from 'node:crypto';

import {
  LINES,
  type LinesPort,
  type MaintainedLine,
} from '@maintenance/application/ports/lines.port';
import {
  ROUTES,
  type RoutesPort,
  type SearchRoute,
} from '@maintenance/application/ports/routes.port';
import { FollowThrough } from '@maintenance/application/services/follow-through.service';
import { PatternFiling } from '@maintenance/application/services/pattern-filing.service';
import {
  Pattern,
  type PatternMember,
} from '@maintenance/domain/aggregates/pattern.aggregate';
import {
  PATTERNS,
  type PatternRepository,
} from '@maintenance/domain/repositories/pattern.repository';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { SystemClock } from '@platform/time/system-clock';
import {
  CLOCK,
  type ClockPort,
} from '@shared-kernel/application/ports/clock.port';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { and, eq, like } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp } from './support/app';
import { eventually } from './support/eventually';
import * as schema from './support/schema';
import { SearchProgresses } from './support/search-progresses';
import { type CreatedTeam, createTeam } from './support/team';

const HOUR_MS = 60 * 60 * 1000;

const ENDED_BECAUSE =
  'No candidate did better than the live config on the searched tasks.';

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

const STATION = {
  id: StationId.of(randomUUID()),
  name: 'Implementation',
  prompt: null,
  delivers: 'itself' as const,
  deliveryNote: null,
};

let maintained: MaintainedLine | null = null;

const lines: LinesPort = {
  line: async (lineId) =>
    maintained?.id.equals(lineId) === true ? maintained : null,
  all: async () => (maintained ? [maintained] : []),
  countOfTeam: async () => 1,
};

let app: INestApplication;
let db: DrizzleDatabase;
let team: CreatedTeam;
let patterns: PatternRepository;

const memberOf = (task: string, at: Date): PatternMember => ({
  correctionId: CorrectionId.of(randomUUID()),
  taskId: TaskId.of(task),
  stationId: STATION.id,
  at,
  by: 'person' as const,
  revert: false,
});

// A pattern of corrections whose search ended with a verdict before Spotlight kept what searches compared on.
const endedBeforeDop33 = async (): Promise<PatternId> => {
  const at = new Date(clock.now().getTime() - 3 * HOUR_MS);
  const pattern = Pattern.ofCorrection({
    id: PatternId.of(randomUUID()),
    workspaceId: team.workspaceId,
    teamId: team.teamId,
    lineId: team.line.id,
    key: `runbook-${randomUUID()}`,
    summary:
      'The agent changes behaviour but leaves the RUNBOOK describing the old behaviour',
    type: 'station',
    member: memberOf('task_1', at),
    surfaces: true,
  })
    .joined(memberOf('task_1', at), true)
    .joined(memberOf('task_2', at), true)
    .claimedForSearch(at)
    .filedToSearch(at, at)
    .searchEnded(ENDED_BECAUSE, new Date(at.getTime() + HOUR_MS));

  pattern.pullEvents();
  await patterns.add(pattern);
  return pattern.id;
};

const searchedAgainNotices = (id: PatternId) =>
  db
    .select({ points: schema.notice.points })
    .from(schema.notice)
    .where(
      and(
        eq(schema.notice.teamId, team.teamId.value),
        like(schema.notice.subject, `pattern ${id.value} searched again %`),
      ),
    );

beforeAll(async () => {
  app = await openApp((module) =>
    module
      .overrideProvider(ROUTES)
      .useValue(routes)
      .overrideProvider(LINES)
      .useValue(lines)
      .overrideProvider(CLOCK)
      .useValue(clock),
  );
  db = app.get(DRIZZLE);
  patterns = app.get<PatternRepository>(PATTERNS);
  team = await createTeam(
    db,
    app.get(DrizzleTaskRepository),
    `searched-again-${randomUUID().slice(0, 8)}`,
  );
  maintained = {
    id: team.line.id,
    workspaceId: team.workspaceId,
    teamId: team.teamId,
    name: 'Delivery',
    repositories: ['acme/api'],
    enabled: true,
    files: true,
    searches: true,
    maxOpen: 1,
    searchMaxOpen: 1,
    needsStation: false,
    stationWarning: null,
    stationDelivers: null,
    station: null,
    stations: [STATION],
    source: null,
  };
});

afterAll(async () => {
  await app.close();
});

describe('a pattern whose search ended with a verdict under the station’s success (DOP-33)', () => {
  it('learns what that search compared on, searches it again on its own claim after a day, tells the team, and does not search again on the same verdict', async () => {
    const id = await endedBeforeDop33();
    const filing = app.get(PatternFiling);

    progresses.set({
      state: 'ended',
      reason: ENDED_BECAUSE,
      waitsFor: 'team',
      comparedOn: null,
      handOver: null,
    });
    await app.get(FollowThrough).searchSettled(team.workspaceId);

    expect((await patterns.find(id))?.searchEnd?.comparedOn).toBe('success');

    await filing.fillSlots(team.line.id);
    expect(searches).toEqual([]);

    clock.shifted(24 * HOUR_MS);
    await filing.fillSlots(team.line.id);

    expect(searches.map((each) => each.patternId.value)).toEqual([id.value]);

    const claim = searches[0]?.evidence;

    expect(JSON.parse(claim?.code ?? '{}')).toMatchObject({
      mode: 'judged-claim',
    });
    expect(await patterns.find(id)).toMatchObject({
      state: 'fixing',
      searchEnd: null,
    });

    const [notice] = await eventually(async () => {
      const found = await searchedAgainNotices(id);

      return found.length > 0 ? found : null;
    });

    expect(notice.points[0]).toMatch(
      /compared on how often the station’s runs succeed\. Searches now compare on a judge’s mark of the pattern on each run/,
    );

    // The new search ends with a verdict on the pattern's own claim: that one stands.
    progresses.set({
      state: 'ended',
      reason: ENDED_BECAUSE,
      waitsFor: 'team',
      comparedOn: claim?.code ?? null,
      handOver: null,
    });
    await app.get(FollowThrough).searchSettled(team.workspaceId);
    progresses.set({ state: 'searching' });

    expect(await patterns.find(id)).toMatchObject({
      state: 'surfaced',
      searchEnd: { comparedOn: claim?.code },
    });

    clock.shifted(48 * HOUR_MS);
    await filing.fillSlots(team.line.id);

    expect(searches).toHaveLength(1);
  }, 60_000);
});

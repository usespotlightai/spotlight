import { randomUUID } from 'node:crypto';

import {
  LINES,
  type LinesPort,
  type MaintainedLine,
} from '@maintenance/application/ports/lines.port';
import {
  ROUTES,
  type RoutesPort,
} from '@maintenance/application/ports/routes.port';
import {
  type FiledMaintenanceTask,
  WORK,
  type WorkPort,
} from '@maintenance/application/ports/work.port';
import { EraseMaintenance } from '@maintenance/application/services/erase-maintenance.service';
import { FollowThrough } from '@maintenance/application/services/follow-through.service';
import { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import {
  PATTERNS,
  type PatternRepository,
} from '@maintenance/domain/repositories/pattern.repository';
import { waitingReasonOf } from '@maintenance/domain/services/pattern-waiting-reason';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { UsageFinding } from '@maintenance/domain/value-objects/usage-finding.vo';
import { Routes } from '@maintenance/infrastructure/acl/routes.adapter';
import {
  PROPOSED_MEMORIES,
  type ProposedMemoriesPort,
} from '@memory/application/ports/proposed-memories.port';
import {
  RETIREMENT_PROPOSALS,
  type RetirementProposalsPort,
} from '@memory/application/ports/retirement-proposals.port';
import type { INestApplication } from '@nestjs/common';
import { EventOutbox } from '@platform/events/event-outbox';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { SystemClock } from '@platform/time/system-clock';
import {
  CONFIG_REVERTS,
  type ConfigRevertsPort,
} from '@replays/application/ports/config-reverts.port';
import {
  STATION_SEARCH_REQUESTS,
  type StationSearchRequestsPort,
} from '@replays/application/ports/station-search-requests.port';
import {
  CLOCK,
  type ClockPort,
} from '@shared-kernel/application/ports/clock.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp } from './support/app';
import { eventually } from './support/eventually';
import { lineChangedOf } from './support/stations';
import { type CreatedTeam, createTeam } from './support/team';

const HOUR_MS = 60 * 60 * 1000;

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

const filed: FiledMaintenanceTask[] = [];

const work = partial<WorkPort>({
  taskNames: async () => new Map(),
  file: async (task) => {
    filed.push(task);
    return TaskId.of(randomUUID());
  },
  completedTask: async () => null,
  task: async (taskId) => ({
    id: taskId,
    workspaceId: team.workspaceId,
    teamId: team.teamId,
    lineId: team.line.id,
    title: 'A maintenance task',
    finishedAt: null,
    pullRequests: [],
  }),
});

const STATION = {
  id: StationId.of(randomUUID()),
  name: 'Implementation',
  prompt: null,
  delivers: 'itself' as const,
  deliveryNote: null,
};

let maintained: MaintainedLine | null = null;

// The error a station search throws while set, as reading a run stored before #1344 did (R11-P3-37).
let searchFailure: Error | null = null;

class FailingRoutes extends Routes {
  override search(
    route: Parameters<RoutesPort['search']>[0],
  ): ReturnType<RoutesPort['search']> {
    return searchFailure ? Promise.reject(searchFailure) : super.search(route);
  }
}

const lines: LinesPort = {
  line: async (lineId) =>
    maintained?.id.equals(lineId) === true ? maintained : null,
  all: async () => (maintained ? [maintained] : []),
  countOfTeam: async () => 1,
};

let app: INestApplication;
let team: CreatedTeam;
let patterns: PatternRepository;

// A pattern of a tool call that fails on the given number of tasks: the more tasks, the higher it ranks.
const surfaced = async (
  tasks: number,
  error = 'bash exited with status 1',
): Promise<PatternId> => {
  const now = clock.now();
  const key = randomUUID();
  const pattern = Pattern.ofFinding({
    id: PatternId.of(randomUUID()),
    workspaceId: team.workspaceId,
    teamId: team.teamId,
    lineId: team.line.id,
    now,
    surfaces: true,
    finding: UsageFinding.of({
      detector: 'failing-tool-call',
      stationId: STATION.id,
      subject: JSON.stringify(['bash', null, `${error} ${key}`]),
      proposal:
        'Fix what makes bash fail in the runs: the tool config, a setup step, or how the repository says to use it',
      summary: `Implementation runs fail bash on ${tasks} tasks in 14 days (${key})`,
      measure: { value: tasks, threshold: 3, unit: 'tasks', currency: null },
      runs: tasks,
      tasks,
      from: new Date(now.getTime() - 30 * HOUR_MS),
      to: new Date(now.getTime() - HOUR_MS),
      agentFingerprint: null,
      facts: [{ label: 'Tool', value: 'bash' }],
      examples: [
        {
          runId: RunId.of(`run_${key}`),
          taskId: TaskId.of(`task_${key}`),
          beganAt: new Date(now.getTime() - HOUR_MS),
          note: 'Failed, then 2 more steps',
          output: null,
          steps: [],
        },
      ],
      namedTasks: [],
    }),
  });

  await patterns.add(pattern);
  return pattern.id;
};

const stateOf = async (id: PatternId): Promise<string | undefined> =>
  (await patterns.find(id))?.state;

beforeAll(async () => {
  app = await openApp((module) =>
    module
      .overrideProvider(WORK)
      .useValue(work)
      .overrideProvider(LINES)
      .useValue(lines)
      .overrideProvider(CLOCK)
      .useValue(clock)
      .overrideProvider(ROUTES)
      .useFactory({
        inject: [
          STATION_SEARCH_REQUESTS,
          PROPOSED_MEMORIES,
          RETIREMENT_PROPOSALS,
          CONFIG_REVERTS,
        ],
        factory: (
          searches: StationSearchRequestsPort,
          memories: ProposedMemoriesPort,
          retirements: RetirementProposalsPort,
          reverts: ConfigRevertsPort,
        ): RoutesPort => {
          return new FailingRoutes(searches, memories, retirements, reverts);
        },
      }),
  );
  patterns = app.get<PatternRepository>(PATTERNS);
  team = await createTeam(
    app.get(DRIZZLE),
    app.get(DrizzleTaskRepository),
    `auto-filing-${randomUUID().slice(0, 8)}`,
  );
  maintained = {
    id: team.line.id,
    workspaceId: team.workspaceId,
    teamId: team.teamId,
    name: 'Lab',
    repositories: ['acme/api'],
    enabled: true,
    files: true,
    searches: false,
    maxOpen: 1,
    searchMaxOpen: 1,
    needsStation: false,
    stationWarning: null,
    stationDelivers: null,
    station: STATION,
    stations: [STATION],
    source: null,
  };
});

afterAll(async () => {
  await app.close();
});

describe('a line that files maintenance tasks itself', () => {
  it('files the highest ranked waiting pattern once a slot frees, and fills a slot on its sweep, never filing one twice', async () => {
    const first = await surfaced(3);
    await eventually(async () => (await stateOf(first)) === 'filed');

    const lower = await surfaced(3);
    const higher = await surfaced(5);
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    expect(await stateOf(lower)).toBe('surfaced');
    expect(await stateOf(higher)).toBe('surfaced');
    expect(filed).toHaveLength(1);

    const fixTask = (await patterns.find(first))?.fixedIn;
    if (!fixTask) {
      throw new Error('the first pattern went to no task');
    }
    await app.get(EraseMaintenance).taskDeleted(fixTask);

    await eventually(async () => (await stateOf(higher)) === 'filed');
    expect(await stateOf(lower)).toBe('surfaced');

    maintained = maintained && { ...maintained, maxOpen: 2 };
    clock.shifted(2 * HOUR_MS);
    await app.get(FollowThrough).processDue();

    expect(await stateOf(lower)).toBe('filed');
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    expect(filed).toHaveLength(3);
    expect(filed.every((each) => each.filedBy === null)).toBe(true);
  }, 60_000);
});

describe('a line that searches by itself', () => {
  it('asks a station search for a pattern about the station config as Spotlight, and keeps why the station refused it while the pattern waits', async () => {
    maintained = maintained && { ...maintained, searches: true, maxOpen: 10 };
    const tasksBefore = filed.length;

    const missing = await surfaced(4, 'No such tool available: bash.');

    await eventually(
      async () => (await patterns.find(missing))?.searchRefusal !== null,
    );

    const waiting = await patterns.find(missing);

    expect(waiting).toMatchObject({
      type: 'station',
      state: 'surfaced',
      searchClaimedAt: null,
      searchRefusal: { reason: 'The station is no longer on the line.' },
    });
    expect(filed).toHaveLength(tasksBefore);
  }, 60_000);
});

describe('a line whose settings changed after a station refused its search', () => {
  it('asks the station again at once, without waiting out the hour (DOP-12)', async () => {
    maintained = maintained && { ...maintained, searches: true, maxOpen: 10 };

    const missing = await surfaced(4, 'No such tool available: bash.');

    await eventually(
      async () => (await patterns.find(missing))?.searchRefusal !== null,
    );

    const first = (await patterns.find(missing))?.searchRefusal?.at;

    await app.get(FollowThrough).processDue();
    expect((await patterns.find(missing))?.searchRefusal?.at).toEqual(first);

    await app
      .get(EventOutbox)
      .record([await lineChangedOf(app.get(DRIZZLE), team.line.id.value, [])]);

    await eventually(
      async () =>
        ((await patterns.find(missing))?.searchRefusal?.at.getTime() ?? 0) >
        (first?.getTime() ?? 0),
    );
  }, 60_000);
});

describe('a line switched to filing by itself', () => {
  it('fills its slots as soon as the line changes, without waiting for the sweep (DOP-2)', async () => {
    maintained = maintained && {
      ...maintained,
      files: false,
      searches: false,
      maxOpen: 10,
    };

    const waiting = await surfaced(6);
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    expect(await stateOf(waiting)).toBe('surfaced');

    maintained = maintained && { ...maintained, files: true };
    await app
      .get(EventOutbox)
      .record([await lineChangedOf(app.get(DRIZZLE), team.line.id.value, [])]);

    await eventually(async () => (await stateOf(waiting)) === 'filed');
  }, 60_000);
});

describe('a line whose maintenance tasks and station searches fill their own slots', () => {
  beforeAll(async () => {
    team = await createTeam(
      app.get(DRIZZLE),
      app.get(DrizzleTaskRepository),
      `slot-pools-${randomUUID().slice(0, 8)}`,
    );
    maintained = maintained && {
      ...maintained,
      id: team.line.id,
      workspaceId: team.workspaceId,
      teamId: team.teamId,
      files: true,
      searches: true,
      maxOpen: 1,
      searchMaxOpen: 1,
    };
  });

  const fixTaskOf = async (id: PatternId): Promise<TaskId> => {
    const taskId = (await patterns.find(id))?.fixedIn;

    if (!taskId) {
      throw new Error('the pattern went to no task');
    }

    return taskId;
  };

  it('asks a station search while its one maintenance task slot is held (DOP-7)', async () => {
    const task = await surfaced(3);
    await eventually(async () => (await stateOf(task)) === 'filed');

    const missing = await surfaced(4, 'No such tool available: bash.');

    await eventually(
      async () => (await patterns.find(missing))?.searchRefusal !== null,
    );
    expect(await stateOf(task)).toBe('filed');
  }, 60_000);

  it('frees the slot of a task whose agent hands it back with the cause elsewhere, gives the pattern back to the team with why, and files the next one (DOP-9)', async () => {
    const held = (await patterns.ofLine(team.line.id)).find(
      (each) => each.state === 'filed',
    );

    if (!held) {
      throw new Error('no pattern holds the task slot');
    }

    const next = await surfaced(3);
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    expect(await stateOf(next)).toBe('surfaced');

    await app.get(FollowThrough).handedBack({
      taskId: await fixTaskOf(held.id),
      suggest: 'elsewhere',
      note: 'The cause is the prompt of Code Review, not the code.',
    });

    await eventually(async () => (await stateOf(next)) === 'filed');
    expect(await patterns.find(held.id)).toMatchObject({
      state: 'surfaced',
      handBack: {
        reason: 'The cause is the prompt of Code Review, not the code.',
      },
    });

    await app.get(FollowThrough).handedBack({
      taskId: await fixTaskOf(next),
      suggest: 'done',
      note: 'Already fixed by #172.',
    });

    expect(await stateOf(next)).toBe('fixing');
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    expect(await stateOf(held.id)).toBe('surfaced');
  }, 60_000);
});

describe('a line whose station search cannot start (R11-P3-37)', () => {
  beforeAll(async () => {
    team = await createTeam(
      app.get(DRIZZLE),
      app.get(DrizzleTaskRepository),
      `search-fails-${randomUUID().slice(0, 8)}`,
    );
    maintained = maintained && {
      ...maintained,
      id: team.line.id,
      workspaceId: team.workspaceId,
      teamId: team.teamId,
      files: true,
      searches: true,
      maxOpen: 10,
      searchMaxOpen: 1,
    };
  });

  it('says on the pattern that Spotlight could not start the search, and asks again at its next sweep', async () => {
    searchFailure = new TypeError(
      "Cannot read properties of undefined (reading 'trim')",
    );

    const missing = await surfaced(4, 'No such tool available: bash.');

    await eventually(
      async () =>
        ((await patterns.find(missing))?.searchFailedAt ?? null) !== null,
    );

    const failed = await patterns.find(missing);

    expect(failed).toMatchObject({
      state: 'surfaced',
      searchClaimedAt: null,
      searchRefusal: null,
    });
    expect(
      failed &&
        waitingReasonOf(
          failed,
          'search',
          { files: true, searches: true, takesTasks: true },
          clock.now(),
        ),
    ).toBe("Spotlight couldn't start the search; it tries again later.");

    searchFailure = null;
    await app.get(FollowThrough).processDue();

    await eventually(
      async () => (await patterns.find(missing))?.searchRefusal !== null,
    );
    expect(await patterns.find(missing)).toMatchObject({
      state: 'surfaced',
      searchFailedAt: null,
      searchRefusal: { reason: 'The station is no longer on the line.' },
    });
  }, 60_000);
});

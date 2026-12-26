import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  LINES,
  type LinesPort,
  type MaintainedLine,
} from '@maintenance/application/ports/lines.port';
import {
  USAGE_DIGESTS,
  type UsageDigestsPort,
  type UsageDigestsRead,
} from '@maintenance/application/ports/usage-digests.port';
import type { UsageRunsPlace } from '@maintenance/application/ports/usage-runs.port';
import {
  type CorrectedTask,
  type FiledMaintenanceTask,
  WORK,
  type WorkPort,
} from '@maintenance/application/ports/work.port';
import { DetectUsagePatterns } from '@maintenance/application/services/detect-usage-patterns.service';
import { FollowThrough } from '@maintenance/application/services/follow-through.service';
import { FAILING_TOOL_CALL_DETECTION } from '@maintenance/domain/services/usage-detectors/failing-tool-call';
import { setupTimesReadOf } from '@maintenance/domain/services/usage-detectors/slow-setup';
import { USAGE_DETECTOR_RULES } from '@maintenance/domain/value-objects/usage-detector';
import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { SystemClock } from '@platform/time/system-clock';
import type { JournalEntry } from '@runs/application/ports/run-journal.port';
import {
  HARNESS_CONNECTED,
  STEP_ENDED,
  STEP_STARTED,
} from '@runs/domain/value-objects/journal-entry-type';
import { RunAttempt } from '@runs/domain/value-objects/run-attempt.vo';
import { DrizzleRunJournal } from '@runs/infrastructure/persistence/drizzle/ledgers/run-journal.ledger';
import {
  CLOCK,
  type ClockPort,
} from '@shared-kernel/application/ports/clock.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { insertRuns } from './support/ended-runs';
import { connected, said } from './support/harness-events';
import { measuredUsageRow } from './support/run-usages';
import { aDispatch, outcomeOf, RAN_IN, requestedByTask } from './support/runs';
import * as schema from './support/schema';
import { insertStations } from './support/stations';
import { type CreatedTeam, createTeam } from './support/team';

const ADMIN_TOKEN = `admin.${randomUUID()}`;

const SECOND_MS = 1000;

const HOUR_MS = 60 * 60 * SECOND_MS;

const DAY_MS = 24 * HOUR_MS;

const PULL_REQUEST = 'https://github.com/acme/api/pull/9';

interface PatternBody {
  readonly id: string;
  readonly source: string;
  readonly detector: string | null;
  readonly type: string;
  readonly state: string;
  readonly summary: string;
  readonly seen: number;
  readonly tasks: number;
  readonly fixingSince: string | null;
  readonly route: {
    readonly kind: string;
    readonly taskId?: string;
  } | null;
  readonly finding: {
    readonly facts: readonly {
      readonly label: string;
      readonly value: string;
    }[];
    readonly examples: readonly {
      readonly runId: string;
      readonly note: string;
    }[];
  } | null;
  readonly settling: {
    readonly window: string;
    readonly runs: number;
    readonly needs?: number;
    readonly waitingFor?: string;
  } | null;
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

const filed: FiledMaintenanceTask[] = [];

const tasks = new Map<string, CorrectedTask>();

const withPullRequest = new Map<string, TaskId>();

const work = partial<WorkPort>({
  file: async (task) => {
    filed.push(task);
    return TaskId.of(randomUUID());
  },
  task: async (taskId) => tasks.get(taskId.value) ?? null,
  taskWithPullRequest: async (_workspaceId, pullRequest) =>
    withPullRequest.get(pullRequest) ?? null,
  note: async () => {},
  taskNames: async () => new Map(),
});

let maintained: MaintainedLine | null = null;

const lines: LinesPort = {
  line: async (lineId) =>
    maintained?.id.equals(lineId) === true ? maintained : null,
  all: async () => (maintained ? [maintained] : []),
  countOfTeam: async () => 1,
};

let app: INestApplication;
let db: DrizzleDatabase;
let journal: DrizzleRunJournal;
let team: CreatedTeam;
let detection: DetectUsagePatterns;
let lineId: string;
let stationId: string;

const encoded = (data: object): string =>
  Buffer.from(JSON.stringify(data)).toString('base64');

interface Timing {
  readonly setupS: number;
  readonly wallS: number;
  readonly agentWorks?: boolean;
}

const journalOf = (beganAt: Date, timing: Timing): JournalEntry[] => {
  const at = (seconds: number) =>
    new Date(beganAt.getTime() + seconds * SECOND_MS);
  const restoreS = Math.round(timing.setupS / 5);
  const harness = connected();
  const message = said('Working.');

  return [
    {
      seq: 1,
      type: STEP_STARTED,
      at: at(0),
      message: 'restore',
      data: encoded({ id: 'r1' }),
    },
    {
      seq: 2,
      type: STEP_ENDED,
      at: at(restoreS),
      message: 'restore',
      data: encoded({ id: 'r1' }),
    },
    {
      seq: 3,
      type: STEP_STARTED,
      at: at(restoreS),
      message: 'setup',
      data: encoded({ id: 's1' }),
    },
    {
      seq: 4,
      type: STEP_ENDED,
      at: at(timing.setupS),
      message: 'setup',
      data: encoded({ id: 's1', output: 'added 900 packages' }),
    },
    {
      seq: 5,
      type: 'working-copy.ready',
      at: at(timing.setupS),
      message: '/workspaces/run',
    },
    {
      seq: 6,
      type: HARNESS_CONNECTED,
      at: at(timing.setupS),
      data: encoded(harness.data),
    },
    ...(timing.agentWorks === false
      ? []
      : [
          {
            seq: 7,
            type: message.type,
            at: at(timing.wallS),
            data: encoded(message.data),
          },
        ]),
    {
      seq: 8,
      type: STEP_STARTED,
      at: at(timing.wallS),
      message: 'archive',
      data: encoded({ id: 'a1' }),
    },
    {
      seq: 9,
      type: STEP_ENDED,
      at: at(timing.wallS + 120),
      message: 'archive',
      data: encoded({ id: 'a1' }),
    },
  ];
};

const ranTask = async (input: {
  taskId: string;
  beganAt: Date;
  timing: Timing | null;
}): Promise<string> => {
  const runId = `run_${randomUUID()}`;
  const endedAt = new Date(input.beganAt.getTime() + 10 * 60 * SECOND_MS);

  await insertRuns(db, {
    ...requestedByTask(input.taskId, { teamId: team.teamId.value }),
    id: runId,
    workspaceId: team.workspaceId.value,
    harness: 'dev',
    state: 'completed',
    ...outcomeOf('completed'),
    attempt: 1,
    suspendedAttempts: [],
    spec: {
      command: { executable: 'sh', args: [] },
      briefing: 'do the thing',
      handover: { options: [], noteLimit: 0 },
      resume: {},
    },
    createdAt: new Date(input.beganAt.getTime() - HOUR_MS),
    queuedAt: input.beganAt,
    ranIn: RAN_IN,
    startedAt: input.beganAt,
    firstStartedAt: input.beganAt,
    endedAt,
  });
  await db.insert(schema.dispatch).values(
    aDispatch({
      runId,
      workspaceId: team.workspaceId.value,
      teamId: team.teamId.value,
      taskId: input.taskId,
      stationId,
      orderedAt: input.beganAt,
      endedAt,
    }),
  );

  if (input.timing) {
    await journal.append(
      RunAttempt.of(RunId.of(runId), 1),
      journalOf(input.beganAt, input.timing),
    );
  }

  await db.insert(schema.runUsage).values(
    measuredUsageRow({
      runId,
      attempt: 1,
      steps: 1,
      harnessCost: 0.4,
      harnessCurrency: 'USD',
    }),
  );
  await db.insert(schema.runFact).values({
    runId,
    workspaceId: team.workspaceId.value,
    teamId: team.teamId.value,
    lineId,
    stationId,
    taskId: input.taskId,
    harness: 'claude-code',
    repositories: ['acme/api'],
    skills: [],
    startedAt: input.beganAt,
    endedAt,
    beganAt: input.beganAt,
    endedAs: 'completed',
    ending: 'completed',
    resolution: 'other',
    ran: true,
    ranAConfig: false,
    runNumber: 1,
    asked: false,
    checks: 'passed',
    checkedAt: endedAt,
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

const rebuiltAll = async (): Promise<void> => {
  let after: string | null = null;

  do {
    const page: { readonly next: string | null } = bodyOf(
      await served(app)
        .post('/api/admin/run-digests/rebuild')
        .set('Authorization', `Bearer ${ADMIN_TOKEN}`)
        .send(after === null ? { limit: 200 } : { after, limit: 200 })
        .expect(200),
    );
    after = page.next;
  } while (after !== null);
};

const setupPattern = async (): Promise<PatternBody> => {
  const { patterns } = bodyOf<{ patterns: readonly PatternBody[] }>(
    await served(app)
      .get(
        `/api/teams/${team.teamId.value}/lines/${lineId}/maintenance/patterns`,
      )
      .set(TEST_USER_HEADER, team.owner.value)
      .expect(200),
  );
  const found = patterns.find((each) => each.detector === 'slow-setup');

  if (!found) {
    throw new Error('no slow setup pattern on the line');
  }

  return found;
};

const SLOW_SETUP_MIGRATION = readFileSync(
  join(
    __dirname,
    '..',
    'drizzle',
    '20261212031500_r11_slow_setup_pattern_type.sql',
  ),
  'utf8',
).split('--> statement-breakpoint');

const TASKS = ['task_a', 'task_b', 'task_c'];

const ranMany = async (input: {
  count: number;
  from: Date;
  timing: (index: number) => Timing | null;
}): Promise<string[]> => {
  const runIds: string[] = [];

  for (let index = 0; index < input.count; index += 1) {
    runIds.push(
      await ranTask({
        taskId: TASKS[index % TASKS.length] ?? 'task_a',
        beganAt: new Date(input.from.getTime() + index * HOUR_MS),
        timing: input.timing(index),
      }),
    );
  }

  return runIds;
};

beforeAll(async () => {
  app = await openApp(
    (module) =>
      module
        .overrideProvider(WORK)
        .useValue(work)
        .overrideProvider(LINES)
        .useValue(lines)
        .overrideProvider(CLOCK)
        .useValue(clock),
    { env: { SPOTLIGHT_ADMIN_TOKEN: ADMIN_TOKEN } },
  );
  detection = app.get(DetectUsagePatterns);
  db = app.get(DRIZZLE);
  journal = new DrizzleRunJournal(new DrizzleContext(db), new SystemClock());
  team = await createTeam(
    db,
    app.get(DrizzleTaskRepository),
    `slow-setup-${randomUUID().slice(0, 8)}`,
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
  const station = {
    id: StationId.of(stationId),
    name: 'Implementation',
    prompt: null,
    delivers: 'itself' as const,
    deliveryNote: null,
  };
  maintained = {
    id: team.line.id,
    workspaceId: team.workspaceId,
    teamId: team.teamId,
    name: 'Default',
    repositories: ['acme/api'],
    enabled: true,
    files: false,
    searches: false,
    maxOpen: 1,
    searchMaxOpen: 1,
    needsStation: false,
    stationWarning: null,
    stationDelivers: null,
    station,
    stations: [station],
    source: null,
  };
});

afterAll(async () => {
  await app.close();
});

describe('maintenance from runs that spend most of their time in setup', () => {
  it('digests the setup time of each run, surfaces the station, files a task with the setup times and settles on the next 10 runs', async () => {
    const start = new Date(clock.now().getTime() - 3 * DAY_MS);
    const slowRuns = await ranMany({
      count: 12,
      from: start,
      timing: () => ({ setupS: 150, wallS: 200 }),
    });
    await ranTask({
      taskId: 'task_a',
      beganAt: new Date(start.getTime() + 13 * HOUR_MS),
      timing: { setupS: 150, wallS: 152, agentWorks: false },
    });
    await ranTask({
      taskId: 'task_b',
      beganAt: new Date(start.getTime() + 14 * HOUR_MS),
      timing: null,
    });

    await rebuiltAll();
    const digests = await db
      .select({ setup: schema.runDigest.setup })
      .from(schema.runDigest)
      .where(inArray(schema.runDigest.runId, slowRuns));
    expect(digests).toHaveLength(12);
    expect(digests[0]?.setup).toEqual({
      setupMs: 150_000,
      wallMs: 200_000,
      steps: [
        { name: 'setup', ms: 120_000 },
        { name: 'restore', ms: 30_000 },
      ],
    });

    await detection.sweep();
    const surfaced = await setupPattern();
    expect(surfaced).toMatchObject({
      source: 'usage',
      type: 'codebase',
      state: 'surfaced',
      summary:
        'Implementation runs spend 75% of their time in setup, 2m 30s per run over the last 12 runs',
      seen: 12,
      tasks: 3,
      settling: null,
    });
    expect(surfaced.finding?.facts).toEqual(
      expect.arrayContaining([
        { label: 'Setup time', value: '2m 30s per run, median' },
        { label: 'Wall time', value: '3m 20s per run, median' },
        { label: 'Slowest setup steps', value: 'setup 2m, restore 30s' },
        {
          label: 'Runs not timed',
          value:
            '2 of 14 runs never reached the agent or could not be read, left out',
        },
      ]),
    );
    expect(surfaced.finding?.examples).toHaveLength(3);

    // Stored before #1339 made it a codebase pattern: about process, or held by the team.
    const migrated = async (
      stored: Partial<typeof schema.pattern.$inferInsert>,
    ) => {
      await db
        .update(schema.pattern)
        .set({ type: 'process', ...stored })
        .where(eq(schema.pattern.id, surfaced.id));
      for (const statement of SLOW_SETUP_MIGRATION) {
        await db.execute(sql.raw(statement));
      }
      return setupPattern();
    };
    expect(await migrated({})).toMatchObject({
      type: 'codebase',
      state: 'surfaced',
    });
    expect(
      await migrated({
        state: 'fixing',
        routeKind: 'team',
        fixingSince: new Date(),
        settlingRuns: 0,
        settlingTasks: 0,
        settlingWaitingFor: 'window-end',
      }),
    ).toMatchObject({
      type: 'codebase',
      state: 'surfaced',
      route: null,
      fixingSince: null,
      settling: null,
    });

    const filing = bodyOf<{ pattern: PatternBody }>(
      await served(app)
        .post(
          `/api/teams/${team.teamId.value}/maintenance/patterns/${surfaced.id}/file`,
        )
        .set(TEST_USER_HEADER, team.owner.value)
        .expect(200),
    );
    expect(filing.pattern).toMatchObject({
      state: 'filed',
      route: { kind: 'task' },
    });
    const [task] = filed;
    expect(filed).toHaveLength(1);
    expect(task.stationId).toEqual(StationId.of(stationId));
    expect(task.title).toBe(`Make setup faster: ${surfaced.summary}`);
    expect(task.description).toContain(
      '- Slowest setup steps: setup 2m, restore 30s',
    );
    expect(task.description).toContain('Setup took 2m 30s of 3m 20s, 75%');

    const fixTask = TaskId.of(filing.pattern.route?.taskId ?? '');
    withPullRequest.set(PULL_REQUEST, fixTask);
    tasks.set(fixTask.value, {
      id: fixTask,
      workspaceId: team.workspaceId,
      teamId: team.teamId,
      lineId: team.line.id,
      title: task.title,
      finishedAt: null,
      pullRequests: [{ url: PULL_REQUEST, merged: false, closed: false }],
    });
    await app.get(FollowThrough).closed({
      workspaceId: team.workspaceId,
      pullRequest: PULL_REQUEST,
      merged: true,
      closedAt: null,
      recordedAt: new Date(),
    });
    const fixing = await setupPattern();
    expect(fixing).toMatchObject({
      state: 'fixing',
      settling: { window: 'runs', runs: 0, needs: 10 },
    });
    const fixedAt = Date.parse(fixing.fixingSince ?? '');

    await ranMany({
      count: 4,
      from: new Date(fixedAt + HOUR_MS),
      timing: () => ({ setupS: 20, wallS: 200 }),
    });
    await rebuiltAll();
    clock.shifted(5 * HOUR_MS);
    await detection.sweep();
    expect((await setupPattern()).settling).toMatchObject({
      window: 'runs',
      runs: 4,
      waitingFor: 'runs',
    });

    await ranMany({
      count: 6,
      from: new Date(fixedAt + 5 * HOUR_MS),
      timing: () => ({ setupS: 20, wallS: 200 }),
    });
    await rebuiltAll();
    clock.shifted(6 * HOUR_MS);
    await detection.sweep();
    expect((await setupPattern()).state).toBe('resolved');

    expect(
      await migrated({ routeKind: 'team', routeTaskId: null }),
    ).toMatchObject({ type: 'codebase', state: 'watching', route: null });
  }, 120_000);

  it('reads a station as not yet digested while a run has no digest with setup times, while failing tool calls still count that digest', async () => {
    const digests = app.get<UsageDigestsPort>(USAGE_DIGESTS);
    const times = {
      timedBetween: async (place: UsageRunsPlace, read: UsageDigestsRead) =>
        setupTimesReadOf(await digests.between(place, read), read.after),
    };
    const place = {
      workspaceId: team.workspaceId,
      teamId: team.teamId,
      stationId: StationId.of(stationId),
    };
    const window = {
      after: new Date(0),
      until: clock.now(),
      runs: 1_000,
    };

    expect((await times.timedBetween(place, window)).kind).toBe('read');

    const runId = await ranTask({
      taskId: 'task_b',
      beganAt: new Date(clock.now().getTime() - HOUR_MS),
      timing: { setupS: 10, wallS: 100 },
    });
    expect(await times.timedBetween(place, window)).toEqual({
      kind: 'undigested',
    });

    await rebuiltAll();
    await db
      .update(schema.runDigest)
      .set({
        shape: USAGE_DETECTOR_RULES['failing-tool-call'].digestShape,
        setup: null,
        earlyReads: null,
        wastedLookups: null,
      })
      .where(eq(schema.runDigest.runId, runId));
    expect(await times.timedBetween(place, window)).toEqual({
      kind: 'undigested',
    });
    expect(
      FAILING_TOOL_CALL_DETECTION.readOf(
        await digests.between(place, window),
        window.after,
      ).kind,
    ).toBe('read');

    await rebuiltAll();
    const read = await times.timedBetween(place, window);
    expect(
      read.kind === 'read'
        ? read.runs.find((each) => each.runId.value === runId)?.setup
        : null,
    ).toEqual({
      setupMs: 10_000,
      wallMs: 100_000,
      steps: [
        { name: 'setup', ms: 8_000 },
        { name: 'restore', ms: 2_000 },
      ],
    });
    expect(await times.timedBetween(place, { ...window, runs: 3 })).toEqual({
      kind: 'cut',
      cap: { most: 3, of: 'runs' },
    });
  });
});

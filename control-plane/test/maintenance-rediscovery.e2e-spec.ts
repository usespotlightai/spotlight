import { randomUUID } from 'node:crypto';

import {
  LINES,
  type LinesPort,
  type MaintainedLine,
} from '@maintenance/application/ports/lines.port';
import {
  type FiledMaintenanceTask,
  WORK,
  type WorkPort,
} from '@maintenance/application/ports/work.port';
import { DetectUsagePatterns } from '@maintenance/application/services/detect-usage-patterns.service';
import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { SystemClock } from '@platform/time/system-clock';
import { RunAttempt } from '@runs/domain/value-objects/run-attempt.vo';
import { DrizzleRunJournal } from '@runs/infrastructure/persistence/drizzle/ledgers/run-journal.ledger';
import {
  CLOCK,
  type ClockPort,
} from '@shared-kernel/application/ports/clock.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { and, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { insertRuns } from './support/ended-runs';
import {
  connected,
  entryOf,
  type HarnessEvent,
  said,
  spent,
  toolChanged,
} from './support/harness-events';
import { seedMemory } from './support/memories';
import { measuredUsageRow } from './support/run-usages';
import { aDispatch, outcomeOf, RAN_IN, requestedByTask } from './support/runs';
import * as schema from './support/schema';
import { insertStations } from './support/stations';
import { insertedTaskWithoutEvents } from './support/tasks';
import { type CreatedTeam, createTeam } from './support/team';

const ADMIN_TOKEN = `admin.${randomUUID()}`;

const HOUR_MS = 60 * 60 * 1000;

const ROUTES = '/workspace/api/src/routes.ts';

interface PatternBody {
  readonly id: string;
  readonly source: string;
  readonly detector: string | null;
  readonly type: string;
  readonly state: string;
  readonly summary: string;
  readonly seen: number;
  readonly tasks: number;
  readonly route: {
    readonly kind: string;
    readonly proposalId: string | null;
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
    readonly tasks?: number;
    readonly settlesAt?: string;
  } | null;
}

interface Rebuilt {
  readonly read: number;
  readonly digested: number;
  readonly unreadable: number;
  readonly undigestible: number;
  readonly next: string | null;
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

const work = partial<WorkPort>({
  file: async (task) => {
    filed.push(task);
    return TaskId.of(randomUUID());
  },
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
let taskIds: readonly string[];

const taskOfRun = new Map<string, string>();

const reading = (id: string, path: string): HarnessEvent =>
  toolChanged({
    id,
    name: 'Read',
    kind: 'read',
    title: `Read ${path}`,
    status: 'completed',
    input: { file_path: path },
  });

const editing = (id: string, path: string): HarnessEvent =>
  toolChanged({
    id,
    name: 'Edit',
    kind: 'edit',
    title: `Edit ${path}`,
    status: 'completed',
    input: { file_path: path },
  });

const searching = (id: string, pattern: string): HarnessEvent =>
  toolChanged({
    id,
    name: 'Grep',
    kind: 'search',
    title: `Grep ${pattern}`,
    status: 'completed',
    input: { pattern },
  });

const rediscovering = (index: number): HarnessEvent[] => [
  said('Looking around first.'),
  spent(0.1),
  reading('r1', ROUTES),
  searching('s1', `handler ${index}`),
  reading('r2', ROUTES),
  spent(0.3),
  editing('e1', '/workspace/api/src/app.ts'),
  reading('r3', '/workspace/api/src/later.ts'),
  spent(0.5),
];

const going = (index: number): HarnessEvent[] => [
  said('Going straight in.'),
  reading('r1', `/workspace/api/src/feature-${index}.ts`),
  editing('e1', '/workspace/api/src/app.ts'),
];

const ranTask = async (input: {
  taskId: string;
  beganAt: Date;
  events?: readonly HarnessEvent[];
  attempts?: readonly (readonly HarnessEvent[] | null)[];
  recordedAt?: Date;
  suspended?: boolean;
}): Promise<string> => {
  const runId = `run_${randomUUID()}`;
  taskOfRun.set(runId, input.taskId);
  const endedAt = new Date(input.beganAt.getTime() + 10 * 60 * 1000);
  const attempts = input.attempts ?? [input.events ?? []];

  await insertRuns(db, {
    ...requestedByTask(input.taskId, { teamId: team.teamId.value }),
    id: runId,
    workspaceId: team.workspaceId.value,
    harness: 'dev',
    state: 'completed',
    ...outcomeOf('completed'),
    attempt: attempts.length,
    suspendedAttempts:
      input.suspended === false
        ? []
        : attempts.slice(0, -1).map((_, index) => index + 1),
    spec: {
      command: { executable: 'sh', args: [] },
      briefing: 'do the thing',
      handover: { options: [], noteLimit: 0 },
      resume: {},
    },
    createdAt: input.beganAt,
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

  for (const [index, events] of attempts.entries()) {
    if (events !== null) {
      await journal.append(
        RunAttempt.of(RunId.of(runId), index + 1),
        [connected(), ...events].map((each, seq) =>
          entryOf(seq + 1, new Date(input.beganAt.getTime() + seq), each),
        ),
      );
    }

    await db.insert(schema.runUsage).values(
      measuredUsageRow({
        runId,
        attempt: index + 1,
        steps: events?.length ?? 0,
        harnessCost: 0.4,
        harnessCurrency: 'USD',
        ...(input.recordedAt ? { recordedAt: input.recordedAt } : {}),
      }),
    );
  }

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

const rebuild = (body: object) =>
  served(app)
    .post('/api/admin/run-digests/rebuild')
    .set('Authorization', `Bearer ${ADMIN_TOKEN}`)
    .send(body);

const rebuiltAll = async (limit: number): Promise<Rebuilt[]> => {
  const pages: Rebuilt[] = [];
  let after: string | null = null;

  do {
    const page: Rebuilt = bodyOf<Rebuilt>(
      await rebuild(after === null ? { limit } : { after, limit }).expect(200),
    );
    pages.push(page);
    after = page.next;
  } while (after !== null);

  return pages;
};

const digestsOf = async (runIds: readonly string[]) =>
  db
    .select({
      runId: schema.runDigest.runId,
      attempt: schema.runDigest.attempt,
      state: schema.runDigest.state,
      earlyReads: schema.runDigest.earlyReads,
    })
    .from(schema.runDigest)
    .where(inArray(schema.runDigest.runId, [...runIds]))
    .orderBy(schema.runDigest.runId, schema.runDigest.attempt);

const linePattern = async (): Promise<PatternBody> => {
  const { patterns } = bodyOf<{ patterns: readonly PatternBody[] }>(
    await served(app)
      .get(
        `/api/teams/${team.teamId.value}/lines/${lineId}/maintenance/patterns`,
      )
      .set(TEST_USER_HEADER, team.owner.value)
      .expect(200),
  );
  const found = patterns.find((each) => each.detector === 'rediscovery');

  if (!found) {
    throw new Error('no rediscovery pattern on the line');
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
    `rediscovery-${randomUUID().slice(0, 8)}`,
  );
  lineId = team.line.id.value;
  taskIds = await Promise.all(
    [1, 2, 3, 4].map(() => insertedTaskWithoutEvents(db, team)),
  );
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

describe('maintenance from reads the agents repeat before their first change', () => {
  it('digests the reads before the first change, surfaces the station, proposes a memory that cites a run, and resolves once the runs after it stop repeating the reads', async () => {
    const now = clock.now().getTime();
    const hoursAgo = (hours: number) => new Date(now - hours * HOUR_MS);
    const taskOf = (index: number): string =>
      taskIds[index % taskIds.length] ?? '';
    const first = await ranTask({
      taskId: taskOf(0),
      beganAt: hoursAgo(40),
      events: rediscovering(0),
    });

    await rebuiltAll(200);
    expect((await digestsOf([first])).map((each) => each.earlyReads)).toEqual([
      {
        reads: [
          {
            kind: 'read',
            tool: 'Read',
            target: 'api/src/routes.ts',
            calls: 2,
            firstStep: 1,
          },
          {
            kind: 'search',
            tool: 'Grep',
            target: 'handler 0',
            calls: 1,
            firstStep: 2,
          },
        ],
        droppedReads: 0,
        calls: 3,
        changed: true,
        cost: { amount: 0.3, currency: 'USD' },
      },
    ]);

    for (const index of [1, 2, 3, 4, 5, 6, 7]) {
      await ranTask({
        taskId: taskOf(index),
        beganAt: hoursAgo(40 - index),
        events: rediscovering(index),
      });
    }
    for (const index of [8, 9]) {
      await ranTask({
        taskId: taskOf(index),
        beganAt: hoursAgo(40 - index),
        events: going(index),
      });
    }
    await rebuiltAll(200);
    await detection.sweep();

    const surfaced = await linePattern();
    const summary =
      'Implementation runs read api/src/routes.ts before their first change in 80% of the last 10 runs';
    expect(surfaced).toMatchObject({
      source: 'usage',
      type: 'memory',
      state: 'surfaced',
      summary,
      seen: 10,
      tasks: 4,
      settling: null,
    });
    expect(surfaced.finding?.facts).toEqual(
      expect.arrayContaining([
        {
          label: 'Read before the first change',
          value: 'api/src/routes.ts in 8 of 10 runs',
        },
        {
          label: 'Calls before the first change',
          value: '3 per run, median',
        },
        {
          label: 'Cost before the first change',
          value: '$0.30 per run, median over 8 runs',
        },
      ]),
    );
    expect(surfaced.finding?.examples).toHaveLength(3);

    const version = await versionOf(surfaced.id);
    await detection.sweep();
    expect(await versionOf(surfaced.id)).toBe(version);

    const filing = bodyOf<{ pattern: PatternBody }>(
      await served(app)
        .post(
          `/api/teams/${team.teamId.value}/maintenance/patterns/${surfaced.id}/file`,
        )
        .set(TEST_USER_HEADER, team.owner.value)
        .expect(200),
    );
    expect(filing.pattern).toMatchObject({
      state: 'fixing',
      route: { kind: 'memory' },
    });
    expect(filed).toEqual([]);
    const proposalId = filing.pattern.route?.proposalId ?? '';
    const cited = firstOf(surfaced.finding?.examples ?? []);

    if (cited === undefined) {
      throw new Error('no example run to cite');
    }

    const review = `/api/teams/${team.teamId.value}/tasks/${taskOfRun.get(cited.runId)}/runs/${cited.runId}/memories`;
    const proposed = bodyOf<{
      memories: readonly {
        id: string;
        state: string;
        body: string;
      }[];
    }>(
      await served(app)
        .get(review)
        .set(TEST_USER_HEADER, team.owner.value)
        .expect(200),
    ).memories.find((each) => each.id === proposalId);
    expect(proposed).toMatchObject({ forgets: null, state: 'proposed' });
    expect(proposed?.body).toBe(
      'Before they change anything, runs usually check api/src/routes.ts. Start there.',
    );
    expect(
      firstOf(
        await db
          .select({
            runId: schema.memoryProposal.runId,
            steps: schema.memoryProposal.steps,
            notes: schema.memoryProposal.notes,
          })
          .from(schema.memoryProposal)
          .where(eq(schema.memoryProposal.id, proposalId)),
      ),
    ).toEqual({ runId: cited.runId, steps: [1], notes: [] });

    clock.shifted(HOUR_MS);
    await detection.sweep();
    expect((await linePattern()).settling).toMatchObject({
      window: 'runs',
      runs: 0,
    });

    const approvedAt = clock.now().getTime();
    const written = await seedMemory(db, {
      workspaceId: team.workspaceId.value,
      teamId: team.teamId.value,
      name: 'start-at-routes',
      body: proposed?.body ?? '',
      stoodFrom: new Date(approvedAt),
    });
    await db
      .update(schema.memoryProposal)
      .set({
        state: 'merged',
        acceptedById: 'user_reviewer',
        acceptedAt: new Date(approvedAt),
        writtenSetId: written.setId,
        writtenName: 'start-at-routes',
        pullRequestRepository: 'acme/handbook',
        pullRequestUrl: 'https://github.com/acme/handbook/pull/1',
        settledAt: new Date(approvedAt),
      })
      .where(eq(schema.memoryProposal.id, proposalId));

    for (const index of [10, 11, 12, 13, 14, 15, 16, 17, 18, 19]) {
      await ranTask({
        taskId: taskOf(index),
        beganAt: new Date(approvedAt + (index - 9) * HOUR_MS),
        events: index < 14 ? rediscovering(index) : going(index),
      });
    }
    await rebuiltAll(200);
    clock.shifted(12 * HOUR_MS);
    await detection.sweep();
    expect((await linePattern()).state).toBe('resolved');
  }, 120_000);
});

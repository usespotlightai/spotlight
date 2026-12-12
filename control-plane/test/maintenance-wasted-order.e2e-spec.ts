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
import { WORK, type WorkPort } from '@maintenance/application/ports/work.port';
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
import { measuredUsageRow } from './support/run-usages';
import { aDispatch, outcomeOf, RAN_IN, requestedByTask } from './support/runs';
import * as schema from './support/schema';
import { SearchProgresses } from './support/search-progresses';
import { insertStations } from './support/stations';
import { insertedTaskWithoutEvents } from './support/tasks';
import { type CreatedTeam, createTeam } from './support/team';

const ADMIN_TOKEN = `admin.${randomUUID()}`;

const HOUR_MS = 60 * 60 * 1000;

const OLD_CONFIG = 'config_old';

const NEW_CONFIG = 'config_new';

const AGENTS_FILE = '/workspace/api/AGENTS.md';

const AGENTS_TEXT =
  'Services:\nUserService lives in api/src/services/user.ts\nRoutes live in api/src/routes.ts';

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
  readonly route: { readonly kind: string } | null;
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
    readonly runs: number;
    readonly needs?: number;
    readonly waitingFor?: string;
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

const work = partial<WorkPort>({
  file: async () => TaskId.of(randomUUID()),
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

const printed = (id: string, text: string): HarnessEvent => ({
  type: 'tool.output',
  data: { id, text, replace: true },
});

const reading = (id: string, path: string): HarnessEvent =>
  toolChanged({
    id,
    name: 'Read',
    kind: 'read',
    title: `Read ${path}`,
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

const testing = (id: string): HarnessEvent =>
  toolChanged({
    id,
    name: 'Bash',
    kind: 'execute',
    title: 'npm test',
    status: 'completed',
    input: { command: 'npm test' },
  });

const searchingFirst = (): HarnessEvent[] => [
  said('Looking for the service.'),
  spent(0.1),
  searching('s1', 'UserService'),
  printed('s1', 'No files found'),
  testing('t1'),
  printed('t1', 'ok'),
  spent(0.25),
  reading('r1', AGENTS_FILE),
  printed('r1', AGENTS_TEXT),
  spent(0.4),
];

const readingFirst = (): HarnessEvent[] => [
  said('Reading the map first.'),
  reading('r1', AGENTS_FILE),
  printed('r1', AGENTS_TEXT),
  searching('s1', 'UserService'),
  printed('s1', 'api/src/services/user.ts:3: export class UserService'),
];

const ranTask = async (input: {
  taskId: string;
  beganAt: Date;
  events: readonly HarnessEvent[];
  config: string;
}): Promise<string> => {
  const runId = `run_${randomUUID()}`;
  const endedAt = new Date(input.beganAt.getTime() + 10 * 60 * 1000);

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
  await journal.append(
    RunAttempt.of(RunId.of(runId), 1),
    [connected(), ...input.events].map((each, seq) =>
      entryOf(seq + 1, new Date(input.beganAt.getTime() + seq), each),
    ),
  );
  await db.insert(schema.runUsage).values(
    measuredUsageRow({
      runId,
      attempt: 1,
      steps: input.events.length,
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
    fingerprint: input.config,
    agentFingerprint: input.config,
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
      wastedLookups: schema.runDigest.wastedLookups,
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
  const found = patterns.find((each) => each.detector === 'wasted-order');

  if (!found) {
    throw new Error('no wasted order pattern on the line');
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
        .overrideProvider(ROUTES)
        .useValue(routes)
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
    `wasted-order-${randomUUID().slice(0, 8)}`,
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

describe('maintenance from a lookup that a later call names', () => {
  it('digests the pair, surfaces the station, files a config search with the later call first, and resolves once fewer than half of the runs on the new config show the pair', async () => {
    const now = clock.now().getTime();
    const hoursAgo = (hours: number) => new Date(now - hours * HOUR_MS);
    const taskOf = (index: number): string =>
      taskIds[index % taskIds.length] ?? '';
    const first = await ranTask({
      taskId: taskOf(0),
      beganAt: hoursAgo(40),
      events: searchingFirst(),
      config: OLD_CONFIG,
    });

    await rebuiltAll(200);
    expect(
      (await digestsOf([first])).map((each) => each.wastedLookups),
    ).toEqual([
      {
        pairs: [
          {
            lookupKind: 'search',
            lookupTool: 'Grep',
            lookupTarget: 'UserService',
            lookupStep: 1,
            laterTool: 'Read',
            laterKey: 'api/AGENTS.md',
            laterStep: 3,
            calls: 2,
            cost: { amount: 0.15, currency: 'USD' },
            example: 'UserService lives in api/src/services/user.ts',
          },
        ],
        droppedPairs: 0,
      },
    ]);

    for (const index of [1, 2, 3, 4, 5, 6, 7]) {
      await ranTask({
        taskId: taskOf(index),
        beganAt: hoursAgo(40 - index),
        events: searchingFirst(),
        config: OLD_CONFIG,
      });
    }
    for (const index of [8, 9]) {
      await ranTask({
        taskId: taskOf(index),
        beganAt: hoursAgo(40 - index),
        events: readingFirst(),
        config: OLD_CONFIG,
      });
    }
    await rebuiltAll(200);
    await detection.sweep();

    const surfaced = await linePattern();
    expect(surfaced).toMatchObject({
      source: 'usage',
      type: 'station',
      state: 'surfaced',
      summary:
        'Implementation runs search Grep "UserService" before Read api/AGENTS.md names it, in 80% of the last 10 runs',
      seen: 10,
      tasks: 4,
      settling: null,
    });
    expect(surfaced.finding?.facts).toEqual(
      expect.arrayContaining([
        { label: 'Lookup', value: 'Grep "UserService"' },
        { label: 'Named later by', value: 'Read api/AGENTS.md' },
        {
          label: 'Runs that show it',
          value: '8 of the last 10 runs, on 4 tasks',
        },
        {
          label: 'Calls between the lookup and the later call',
          value: '2 per run, median, 16 in all',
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
      route: { kind: 'search' },
      fixingSince: null,
      settling: null,
    });
    await progresses.merged(app, team.workspaceId, clock.now());
    const merged = await linePattern();
    expect(merged).toMatchObject({
      state: 'fixing',
      settling: { runs: 0, waitingFor: 'runs-on-new-config' },
    });
    const [search] = searches;
    expect(searches).toHaveLength(1);
    expect(search.stationId).toEqual(StationId.of(stationId));
    expect(search.hypothesis).toContain(
      'Change the station prompt so that the agents call Read api/AGENTS.md first, before they search Grep "UserService"',
    );
    const fixedAt = Date.parse(merged.fixingSince ?? '');

    for (const index of [10, 11, 12, 13]) {
      await ranTask({
        taskId: taskOf(index),
        beganAt: new Date(fixedAt + (index - 9) * HOUR_MS),
        events: searchingFirst(),
        config: OLD_CONFIG,
      });
    }
    await rebuiltAll(200);
    clock.shifted(6 * HOUR_MS);
    await detection.sweep();
    expect((await linePattern()).settling).toMatchObject({
      runs: 0,
      waitingFor: 'runs-on-new-config',
    });

    for (const index of [20, 21, 22, 23, 24, 25, 26, 27, 28, 29]) {
      await ranTask({
        taskId: taskOf(index),
        beganAt: new Date(fixedAt + (index - 15) * HOUR_MS),
        events: index < 24 ? searchingFirst() : readingFirst(),
        config: NEW_CONFIG,
      });
    }
    await rebuiltAll(200);
    clock.shifted(12 * HOUR_MS);
    await detection.sweep();
    expect((await linePattern()).state).toBe('resolved');
  }, 120_000);
});

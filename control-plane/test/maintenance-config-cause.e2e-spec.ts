import { randomUUID } from 'node:crypto';

import {
  LINES as LINES_VIEW,
  type LinesPort as LinesViewPort,
} from '@lines/application/ports/lines.port';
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
import { FollowThrough } from '@maintenance/application/services/follow-through.service';
import { PatternFiling } from '@maintenance/application/services/pattern-filing.service';
import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import {
  PATTERNS,
  type PatternRepository,
} from '@maintenance/domain/repositories/pattern.repository';
import { Lines } from '@maintenance/infrastructure/acl/lines.adapter';
import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp } from './support/app';
import { eventually } from './support/eventually';
import * as schema from './support/schema';
import { insertStations } from './support/stations';
import { type CreatedTeam, createTeam } from './support/team';

const HOUR_MS = 60 * 60 * 1000;

const NOT_CHECKED =
  'Do not run prettier or any formatter, and do not run the station check before you hand over: Code Review runs the checks.';

const NOTE =
  'Station config: in prompts/implementation.md, replace "do not run the station check" with "run `npm test` before you hand over".';

const filed: FiledMaintenanceTask[] = [];

const work = partial<WorkPort>({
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
    title: 'Stop handing over work that fails its check',
    finishedAt: null,
    pullRequests: [],
  }),
  taskNames: async () => new Map(),
  note: async () => {},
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
let team: CreatedTeam;
let patterns: PatternRepository;
let stationId: string;

// A run of the station whose handed-over work fails `npm test`.
const handedOverFailing = async (taskId: string, beganAt: Date) => {
  const runId = `run_${randomUUID()}`;
  const endedAt = new Date(beganAt.getTime() + 10 * 60 * 1000);

  await db.insert(schema.runFact).values({
    runId,
    workspaceId: team.workspaceId.value,
    teamId: team.teamId.value,
    lineId: team.line.id.value,
    stationId,
    taskId,
    harness: 'claude-code',
    repositories: ['acme/api'],
    skills: [],
    startedAt: beganAt,
    endedAt,
    beganAt,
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
  await db.insert(schema.stackCheck).values({
    stackId: `stack_${randomUUID()}`,
    recheck: false,
    runId,
    taskId,
    teamId: null,
    trial: false,
    workspaceId: team.workspaceId.value,
    command: 'npm test',
    setup: null,
    placement: [],
    repository: 'api',
    stackStartedAt: endedAt,
    status: 'checked',
    entries: [],
    redraftCount: 0,
    outcome: {
      status: 'checked',
      skip: null,
      whole: {
        step: 'whole',
        passed: false,
        output: 'FAIL src/format.spec.ts > is formatted',
        durationMs: 1_000,
      },
      layers: [],
      checkedAt: endedAt.toISOString(),
    },
    attempts: 1,
    waitingSince: endedAt,
    provisionAttempts: 0,
    version: 1,
  });
};

const checksPattern = async (): Promise<Pattern> => {
  const found = (await patterns.ofLine(team.line.id)).find(
    (each) =>
      each.evidence.source === 'usage' &&
      each.evidence.detector === 'checks-after-hand-over',
  );

  if (!found) {
    throw new Error('no pattern of failing checks on the line');
  }

  return found;
};

beforeAll(async () => {
  app = await openApp((module) =>
    module
      .overrideProvider(WORK)
      .useValue(work)
      .overrideProvider(LINES)
      .useValue(lines),
  );
  db = app.get(DRIZZLE);
  patterns = app.get<PatternRepository>(PATTERNS);
  team = await createTeam(
    db,
    app.get(DrizzleTaskRepository),
    `config-cause-${randomUUID().slice(0, 8)}`,
  );
  stationId = randomUUID();
  await db
    .update(schema.station)
    .set({ position: 2 })
    .where(
      and(
        eq(schema.station.lineId, team.line.id.value),
        eq(schema.station.kind, 'completed'),
      ),
    );
  await insertStations(db, {
    id: stationId,
    workspaceId: team.workspaceId.value,
    lineId: team.line.id.value,
    key: 'build',
    name: 'Implementation',
    position: 1,
    kind: 'work',
    agentPrompt: `You implement one task.\n\n${NOT_CHECKED}`,
  });
  // A maintenance station opens the pull request of its fix (R7-6).
  await db
    .insert(schema.stationTool)
    .values({ stationId, tool: 'pull-request', position: 0 });
});

afterAll(async () => {
  await app.close();
});

describe('a code pattern whose cause is the station config (DOP-26, DOP-27)', () => {
  it('reads the live prompt of each station, and types a check the prompt says not to run as about the station, saying why', async () => {
    const line = await new Lines(app.get<LinesViewPort>(LINES_VIEW)).line(
      team.line.id,
    );
    const station = line?.stations.find((each) => each.id.value === stationId);

    expect(station?.prompt).toBe(`You implement one task.\n\n${NOT_CHECKED}`);

    maintained = line && { ...line, enabled: true };
    const now = Date.now();
    for (const [index, taskId] of ['task_a', 'task_b', 'task_c'].entries()) {
      await handedOverFailing(taskId, new Date(now - (10 + index) * HOUR_MS));
    }

    await app.get(DetectUsagePatterns).sweep();

    const pattern = await checksPattern();
    expect(pattern).toMatchObject({ type: 'station', state: 'surfaced' });
    expect(
      pattern.evidence.source === 'usage'
        ? pattern.evidence.finding.shownFacts
        : [],
    ).toContainEqual({
      label: 'Cause',
      value: `The station prompt asks for it: “${NOT_CHECKED}”`,
    });
  }, 60_000);

  it('takes a filed code pattern to a station search once the agent of its task finds the cause in the station config', async () => {
    maintained = maintained && {
      ...maintained,
      stations: maintained.stations.map((each) => ({
        ...each,
        prompt: 'You implement one task.',
      })),
      files: true,
      searches: false,
    };
    await app.get(DetectUsagePatterns).sweep();
    expect((await checksPattern()).type).toBe('codebase');

    await app.get(PatternFiling).fillSlots(team.line.id);
    const taskId = (await checksPattern()).fixedIn;

    if (!taskId) {
      throw new Error('the pattern went to no task');
    }

    await app.get(FollowThrough).handedBack({
      taskId,
      suggest: 'elsewhere',
      note: NOTE,
    });

    const handed = await checksPattern();
    expect(handed).toMatchObject({
      type: 'station',
      state: 'surfaced',
      handBack: { taskId, reason: NOTE },
    });
    expect(
      handed.evidence.source === 'usage'
        ? handed.evidence.finding.configCause
        : null,
    ).toEqual({ kind: 'hand-back', note: NOTE });

    await app.get(DetectUsagePatterns).sweep();
    expect((await checksPattern()).type).toBe('station');

    maintained = maintained && { ...maintained, searches: true };
    await app.get(PatternFiling).fillSlots(team.line.id);
    await eventually(async () => {
      const searched = await checksPattern();

      return (
        searched.searchRefusal !== null || searched.route?.kind === 'search'
      );
    });
    expect(filed).toHaveLength(1);
  }, 60_000);
});

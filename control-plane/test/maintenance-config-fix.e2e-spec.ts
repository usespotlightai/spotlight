import { randomUUID } from 'node:crypto';

import {
  FIX_CHANGES,
  type FixChangesPort,
} from '@maintenance/application/ports/fix-changes.port';
import {
  LINES,
  type LinesPort,
  type MaintainedLine,
} from '@maintenance/application/ports/lines.port';
import {
  type CorrectedTask,
  WORK,
  type WorkPort,
} from '@maintenance/application/ports/work.port';
import { FollowThrough } from '@maintenance/application/services/follow-through.service';
import { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import {
  PATTERNS,
  type PatternRepository,
} from '@maintenance/domain/repositories/pattern.repository';
import { CONFIG_FIX_TAKES_EFFECT_WITHIN_MS } from '@maintenance/domain/services/config-fix';
import type { ChangedFile } from '@maintenance/domain/value-objects/config-source';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { UsageFinding } from '@maintenance/domain/value-objects/usage-finding.vo';
import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { SystemClock } from '@platform/time/system-clock';
import {
  CLOCK,
  type ClockPort,
} from '@shared-kernel/application/ports/clock.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import * as schema from './support/schema';
import { insertStations } from './support/stations';
import { type CreatedTeam, createTeam } from './support/team';

const HOUR_MS = 60 * 60 * 1000;

const REPOSITORY = 'acme/api';

const SOURCE = { repository: REPOSITORY, path: 'spotlight/line-core.tf' };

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

const tasks = new Map<string, CorrectedTask>();

const withPullRequest = new Map<string, TaskId>();

const changed = new Map<string, readonly ChangedFile[]>();

const work = partial<WorkPort>({
  task: async (taskId) => tasks.get(taskId.value) ?? null,
  taskWithPullRequest: async (_workspaceId, pullRequest) =>
    withPullRequest.get(pullRequest) ?? null,
});

const fixChanges: FixChangesPort = {
  changedIn: async (_workspaceId, pullRequest) =>
    changed.get(pullRequest) ?? [],
};

let maintained: MaintainedLine | null = null;

const lines: LinesPort = {
  line: async (lineId) =>
    maintained?.id.equals(lineId) === true ? maintained : null,
  all: async () => (maintained ? [maintained] : []),
};

let app: INestApplication;
let db: DrizzleDatabase;
let team: CreatedTeam;
let patterns: PatternRepository;
let stations = 0;

interface PatternBody {
  readonly id: string;
  readonly state: string;
  readonly configFix: {
    readonly mergedAt: string;
    readonly unappliedAt: string | null;
  } | null;
}

const listed = async (patternId: string): Promise<PatternBody> => {
  const { patterns: all } = bodyOf<{ patterns: readonly PatternBody[] }>(
    await served(app)
      .get(
        `/api/teams/${team.teamId.value}/lines/${team.line.id.value}/maintenance/patterns`,
      )
      .set(TEST_USER_HEADER, team.owner.value)
      .expect(200),
  );
  const found = all.find((each) => each.id === patternId);

  if (!found) {
    throw new Error(`no pattern ${patternId} on the line`);
  }

  return found;
};

const ranAt = async (
  stationId: string,
  beganAt: Date,
  agentFingerprint: string,
): Promise<void> => {
  const endedAt = new Date(beganAt.getTime() + 10 * 60 * 1000);

  await db.insert(schema.runFact).values({
    runId: `run_${randomUUID()}`,
    workspaceId: team.workspaceId.value,
    teamId: team.teamId.value,
    lineId: team.line.id.value,
    stationId,
    taskId: `task_${randomUUID()}`,
    harness: 'claude-code',
    model: 'claude-sonnet-4-5',
    effort: 'medium',
    repositories: [REPOSITORY],
    skills: [],
    fingerprint: agentFingerprint,
    agentFingerprint,
    startedAt: beganAt,
    endedAt,
    beganAt,
    queuedMs: 0,
    runningMs: 10 * 60 * 1000,
    endedAs: 'completed',
    ending: 'completed',
    resolution: 'other',
    ran: true,
    ranAConfig: false,
    runNumber: 1,
    asked: false,
    usageRecorded: true,
    steps: 10,
    errors: 0,
    changedLines: 0,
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

// A pattern of a tool call that fails at its station, filed to a task whose pull request then merges.
const mergedFix = async (
  files: readonly ChangedFile[],
): Promise<{ patternId: string; stationId: string }> => {
  const stationId = randomUUID();
  const now = clock.now();
  const hoursAgo = (hours: number) => new Date(now.getTime() - hours * HOUR_MS);

  stations += 1;
  await db
    .update(schema.station)
    .set({ position: stations + 1 })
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
    key: `build-${stationId.slice(0, 8)}`,
    name: 'Implementation',
    position: stations,
    kind: 'work',
  });

  const fixTask = TaskId.of(randomUUID());
  const pullRequest = `https://github.com/${REPOSITORY}/pull/${Math.floor(Math.random() * 1_000_000)}`;
  const pattern = Pattern.ofFinding({
    id: PatternId.of(randomUUID()),
    workspaceId: team.workspaceId,
    teamId: team.teamId,
    lineId: team.line.id,
    now: hoursAgo(2),
    surfaces: true,
    finding: UsageFinding.of({
      detector: 'failing-tool-call',
      stationId: StationId.of(stationId),
      subject: `["bash",null,"No such tool available: bash ${stationId}"]`,
      proposal:
        'Fix what makes bash fail in the runs: the tool config, a setup step, or how the repository says to use it',
      summary: `Implementation runs fail bash on 3 tasks in 14 days (${stationId})`,
      measure: { value: 3, threshold: 3, unit: 'tasks', currency: null },
      runs: 3,
      tasks: 3,
      from: hoursAgo(30),
      to: hoursAgo(3),
      agentFingerprint: null,
      facts: [{ label: 'Tool', value: 'bash' }],
      examples: [
        {
          runId: RunId.of('run_1'),
          taskId: TaskId.of('task_1'),
          beganAt: hoursAgo(3),
          note: 'Failed, then 2 more steps',
          output: null,
          steps: [],
        },
      ],
      namedTasks: [],
    }),
  }).filed({ kind: 'task', taskId: fixTask }, hoursAgo(1));

  await patterns.add(pattern);
  withPullRequest.set(pullRequest, fixTask);
  changed.set(pullRequest, files);
  tasks.set(fixTask.value, {
    id: fixTask,
    workspaceId: team.workspaceId,
    teamId: team.teamId,
    lineId: team.line.id,
    title: 'Stop a tool call failing in the runs',
    pullRequests: [{ url: pullRequest, merged: false, closed: false }],
  });
  await ranAt(stationId, hoursAgo(5), 'fp_old');

  await app.get(FollowThrough).closed({
    workspaceId: team.workspaceId,
    pullRequest,
    merged: true,
  });

  return { patternId: pattern.id.value, stationId };
};

beforeAll(async () => {
  app = await openApp((module) =>
    module
      .overrideProvider(WORK)
      .useValue(work)
      .overrideProvider(LINES)
      .useValue(lines)
      .overrideProvider(FIX_CHANGES)
      .useValue(fixChanges)
      .overrideProvider(CLOCK)
      .useValue(clock),
  );
  db = app.get(DRIZZLE);
  patterns = app.get<PatternRepository>(PATTERNS);
  team = await createTeam(
    db,
    app.get(DrizzleTaskRepository),
    `config-fix-${randomUUID().slice(0, 8)}`,
  );
  maintained = {
    id: team.line.id,
    workspaceId: team.workspaceId,
    teamId: team.teamId,
    name: 'Default',
    repositories: [REPOSITORY],
    enabled: true,
    files: false,
    maxOpen: 5,
    needsStation: false,
    station: null,
    stations: [],
    source: SOURCE,
  };
});

afterAll(async () => {
  await app.close();
});

describe('a maintenance fix that changed the station config', () => {
  it('sends the pattern back to the team when the runs still use the old config after the fix merged, and stops checking once they use a new one', async () => {
    const unapplied = await mergedFix([
      {
        repository: REPOSITORY,
        path: 'spotlight/skills/core/conventions/SKILL.md',
      },
    ]);
    const applied = await mergedFix([
      { repository: REPOSITORY, path: 'spotlight/prompts/core/build.md' },
    ]);
    const ofCode = await mergedFix([
      { repository: REPOSITORY, path: 'src/tools/run.ts' },
    ]);
    const mergedAt = clock.now();

    const checking = await listed(unapplied.patternId);
    expect(checking.state).toBe('fixing');
    expect(checking.configFix).toMatchObject({ unappliedAt: null });
    expect((await listed(ofCode.patternId)).configFix).toBeNull();

    await ranAt(
      unapplied.stationId,
      new Date(mergedAt.getTime() + HOUR_MS),
      'fp_old',
    );
    await ranAt(
      applied.stationId,
      new Date(mergedAt.getTime() + HOUR_MS),
      'fp_new',
    );
    clock.shifted(2 * HOUR_MS);
    await app.get(FollowThrough).processDue();

    expect((await listed(unapplied.patternId)).state).toBe('fixing');
    expect(await listed(applied.patternId)).toMatchObject({
      state: 'fixing',
      configFix: null,
    });

    clock.shifted(CONFIG_FIX_TAKES_EFFECT_WITHIN_MS);
    await app.get(FollowThrough).processDue();

    // Only a run soon after the merge, which can come before a person applies the change: the quiet station waits for its next run.
    expect((await listed(unapplied.patternId)).state).toBe('fixing');

    await ranAt(
      unapplied.stationId,
      new Date(
        mergedAt.getTime() + CONFIG_FIX_TAKES_EFFECT_WITHIN_MS + HOUR_MS,
      ),
      'fp_old',
    );
    clock.shifted(2 * HOUR_MS);
    await app.get(FollowThrough).processDue();

    const missed = await listed(unapplied.patternId);
    expect(missed.state).toBe('surfaced');
    expect(missed.configFix?.unappliedAt).not.toBeNull();
    expect(Date.parse(missed.configFix?.mergedAt ?? '')).toBe(
      Date.parse(checking.configFix?.mergedAt ?? ''),
    );
    expect((await listed(ofCode.patternId)).state).toBe('fixing');
  }, 120_000);
});

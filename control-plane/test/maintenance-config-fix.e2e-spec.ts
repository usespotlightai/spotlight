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
import { firstOf } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { aDispatch, outcomeOf, RAN_IN, requestedByTask } from './support/runs';
import * as schema from './support/schema';
import { insertStations } from './support/stations';
import { type CreatedTeam, createTeam } from './support/team';

const HOUR_MS = 60 * 60 * 1000;

const REPOSITORY = 'acme/api';

const SOURCE = { repository: REPOSITORY, path: 'spotlight/line-core.tf' };

const SKILL_FILE = 'spotlight/skills/core/conventions/SKILL.md';

const SPEC = {
  command: { executable: 'sh', args: [] },
  briefing: 'do the thing',
  handover: { options: [], noteLimit: 0 },
  resume: {},
};

const CONFIG = {
  prompt: 'Implement the task.',
  harness: 'claude-code',
  model: 'sonnet',
  effort: null,
  profile: null,
  image: null,
  repositories: [],
  skills: [{ key: 'conventions', hash: 'skill_old' }],
  tools: [],
  decisions: false,
  memories: false,
};

// The station configs the runs use, by the fingerprint of each: the one before the fix, one where an unrelated Terraform apply changed the model, and one each where the fix's skill or prompt reached the runs.
const CONFIGS = {
  old: { fingerprint: 'a'.repeat(64), parts: CONFIG },
  otherModel: {
    fingerprint: 'b'.repeat(64),
    parts: { ...CONFIG, model: 'opus' },
  },
  newSkill: {
    fingerprint: 'c'.repeat(64),
    parts: { ...CONFIG, skills: [{ key: 'conventions', hash: 'skill_new' }] },
  },
  newPrompt: {
    fingerprint: 'd'.repeat(64),
    parts: { ...CONFIG, prompt: 'Implement the task, and call Bash.' },
  },
} as const;

type ConfigName = keyof typeof CONFIGS;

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

const noted: { taskId: string; text: string }[] = [];

const work = partial<WorkPort>({
  note: async (taskId, text) => {
    noted.push({ taskId: taskId.value, text });
  },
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
  countOfTeam: async () => 1,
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
    readonly files: readonly string[] | null;
    readonly unappliedAt: string | null;
    readonly unappliedParts:
      | readonly { readonly kind: string; readonly key: string | null }[]
      | null;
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

// Work keeps the parts of each config with the run it dispatched on it.
const kept = async (): Promise<void> => {
  const station = firstOf(
    await db
      .select({ id: schema.station.id })
      .from(schema.station)
      .where(eq(schema.station.lineId, team.line.id.value))
      .limit(1),
  );

  for (const { fingerprint, parts } of Object.values(CONFIGS)) {
    const runId = randomUUID();
    const taskId = team.list.id.value;

    await db.insert(schema.run).values({
      id: runId,
      workspaceId: team.workspaceId.value,
      harness: 'dev',
      ...requestedByTask(taskId, { teamId: team.teamId.value }),
      state: 'completed',
      ...outcomeOf('completed'),
      spec: SPEC,
      createdAt: new Date(),
      ranIn: RAN_IN,
      startedAt: new Date(),
      firstStartedAt: new Date(),
      queuedMs: 0,
      runningMs: 0,
      endedAt: new Date(),
    });
    await db.insert(schema.dispatch).values(
      aDispatch({
        runId,
        workspaceId: team.workspaceId.value,
        teamId: team.teamId.value,
        taskId,
        stationId: station?.id,
        fingerprint,
        config: parts,
        endedAt: new Date(),
      }),
    );
  }
};

const ranAt = async (
  stationId: string,
  beganAt: Date,
  config: ConfigName,
): Promise<void> => {
  const endedAt = new Date(beganAt.getTime() + 10 * 60 * 1000);
  const { fingerprint } = CONFIGS[config];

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
    fingerprint,
    agentFingerprint: fingerprint,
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

// A pattern of a tool call that fails at a new station of its own, waiting for the team.
const surfacedAtStation = async (): Promise<{
  pattern: Pattern;
  stationId: string;
}> => {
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
      subject: `["bash",null,"bash exited with status 1 ${stationId}"]`,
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
  });

  return { pattern, stationId };
};

// A pattern of a tool call that fails at its station, filed to a task whose pull request then merges.
const mergedFix = async (
  files: readonly ChangedFile[],
): Promise<{ patternId: string; stationId: string }> => {
  const { pattern: surfaced, stationId } = await surfacedAtStation();
  const hoursAgo = (hours: number) =>
    new Date(clock.now().getTime() - hours * HOUR_MS);
  const fixTask = TaskId.of(randomUUID());
  const pullRequest = `https://github.com/${REPOSITORY}/pull/${Math.floor(Math.random() * 1_000_000)}`;
  const pattern = surfaced.filed(
    { kind: 'task', taskId: fixTask },
    hoursAgo(1),
  );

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
  await ranAt(stationId, hoursAgo(5), 'old');

  await app.get(FollowThrough).closed({
    workspaceId: team.workspaceId,
    pullRequest,
    merged: true,
    recordedAt: new Date(),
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
  await kept();
  maintained = {
    id: team.line.id,
    workspaceId: team.workspaceId,
    teamId: team.teamId,
    name: 'Default',
    repositories: [REPOSITORY],
    enabled: true,
    files: false,
    searches: false,
    maxOpen: 5,
    searchMaxOpen: 1,
    needsStation: false,
    stationWarning: null,
    stationDelivers: null,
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
      { repository: REPOSITORY, path: SKILL_FILE },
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
    expect(checking.configFix).toMatchObject({
      files: ['skills/core/conventions/SKILL.md'],
      unappliedAt: null,
    });
    expect((await listed(ofCode.patternId)).configFix).toBeNull();

    await ranAt(
      unapplied.stationId,
      new Date(mergedAt.getTime() + HOUR_MS),
      'old',
    );
    await ranAt(
      applied.stationId,
      new Date(mergedAt.getTime() + HOUR_MS),
      'newPrompt',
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
      'old',
    );
    clock.shifted(2 * HOUR_MS);
    await app.get(FollowThrough).processDue();

    const missed = await listed(unapplied.patternId);
    expect(missed.state).toBe('surfaced');
    expect(missed.configFix?.unappliedAt).not.toBeNull();
    expect(Date.parse(missed.configFix?.mergedAt ?? '')).toBe(
      Date.parse(checking.configFix?.mergedAt ?? ''),
    );
    expect(missed.configFix?.unappliedParts).toEqual([
      { kind: 'skill', key: 'conventions' },
    ]);
    expect((await listed(ofCode.patternId)).state).toBe('fixing');
  }, 120_000);

  it('does not take an unrelated change to the station config for the fix, and names the part the runs still use (R6-57)', async () => {
    const skillFix = await mergedFix([
      { repository: REPOSITORY, path: SKILL_FILE },
    ]);
    const reached = await mergedFix([
      { repository: REPOSITORY, path: SKILL_FILE },
    ]);
    const mergedAt = clock.now();

    // A Terraform apply that changed only the model, soon after the merge and once the time is up.
    await ranAt(
      skillFix.stationId,
      new Date(mergedAt.getTime() + HOUR_MS),
      'otherModel',
    );
    await ranAt(
      reached.stationId,
      new Date(mergedAt.getTime() + HOUR_MS),
      'newSkill',
    );
    clock.shifted(2 * HOUR_MS);
    await app.get(FollowThrough).processDue();

    expect((await listed(skillFix.patternId)).configFix).toMatchObject({
      unappliedAt: null,
    });
    expect((await listed(reached.patternId)).configFix).toBeNull();

    await ranAt(
      skillFix.stationId,
      new Date(
        mergedAt.getTime() + CONFIG_FIX_TAKES_EFFECT_WITHIN_MS + HOUR_MS,
      ),
      'otherModel',
    );
    clock.shifted(CONFIG_FIX_TAKES_EFFECT_WITHIN_MS + 2 * HOUR_MS);
    await app.get(FollowThrough).processDue();

    const missed = await listed(skillFix.patternId);
    expect(missed.state).toBe('surfaced');
    expect(missed.configFix?.unappliedParts).toEqual([
      { kind: 'skill', key: 'conventions' },
    ]);
  }, 120_000);
});

interface DetailBody {
  readonly pattern: PatternBody & {
    readonly route: {
      readonly kind: string;
      readonly by: string | null;
    } | null;
  };
  readonly configChangedAt: string | null;
}

const detail = async (patternId: string): Promise<DetailBody> =>
  bodyOf<DetailBody>(
    await served(app)
      .get(`/api/teams/${team.teamId.value}/maintenance/patterns/${patternId}`)
      .set(TEST_USER_HEADER, team.owner.value)
      .expect(200),
  );

const fixedInConfig = (patternId: string, as = team.owner.value) =>
  served(app)
    .post(
      `/api/teams/${team.teamId.value}/maintenance/patterns/${patternId}/fixed-in-config`,
    )
    .set(TEST_USER_HEADER, as);

describe('a fix a person made in the station config by hand (R8-26)', () => {
  const waiting = async (): Promise<{
    patternId: string;
    stationId: string;
  }> => {
    const { pattern, stationId } = await surfacedAtStation();

    await patterns.add(pattern);
    for (const hours of [31, 5]) {
      await ranAt(
        stationId,
        new Date(clock.now().getTime() - hours * HOUR_MS),
        'old',
      );
    }
    return { patternId: pattern.id.value, stationId };
  };

  it('offers the config change since the pattern surfaced, and watches it once the person says it fixed the pattern', async () => {
    const { patternId, stationId } = await waiting();
    const changedAt = new Date(clock.now().getTime() - HOUR_MS);

    await ranAt(stationId, changedAt, 'newPrompt');

    const justBefore = new Date(changedAt.getTime() - 1).toISOString();

    expect(await detail(patternId)).toMatchObject({
      pattern: { fixesInConfig: true },
      configChangedAt: justBefore,
    });

    const fixed = bodyOf<DetailBody>(
      await fixedInConfig(patternId).expect(200),
    );

    expect(fixed.pattern.state).toBe('fixing');
    expect(fixed.pattern.route).toMatchObject({
      kind: 'config',
      by: team.owner.value,
    });
    expect(fixed.pattern.configFix).toMatchObject({
      mergedAt: justBefore,
      files: null,
      unappliedAt: null,
    });
    expect(fixed.configChangedAt).toBeNull();

    await ranAt(stationId, new Date(clock.now().getTime() - 1000), 'newPrompt');
    clock.shifted(2 * HOUR_MS);
    await app.get(FollowThrough).processDue();

    expect(await listed(patternId)).toMatchObject({
      state: 'fixing',
      configFix: null,
    });
    await fixedInConfig(patternId).expect(422);
  }, 120_000);

  it('checks a hand fix the runs have not shown yet, and sends the pattern back when they keep the old config', async () => {
    const { patternId, stationId } = await waiting();

    expect((await detail(patternId)).configChangedAt).toBeNull();

    const markedAt = clock.now();
    const fixed = bodyOf<DetailBody>(
      await fixedInConfig(patternId).expect(200),
    );

    // No change shows yet, so the fix is the config applied when the person said so.
    const mergedAt = Date.parse(fixed.pattern.configFix?.mergedAt ?? '');
    expect(mergedAt).toBeGreaterThanOrEqual(markedAt.getTime());
    expect(mergedAt - markedAt.getTime()).toBeLessThan(60_000);

    await ranAt(
      stationId,
      new Date(
        markedAt.getTime() + CONFIG_FIX_TAKES_EFFECT_WITHIN_MS + HOUR_MS,
      ),
      'old',
    );
    clock.shifted(CONFIG_FIX_TAKES_EFFECT_WITHIN_MS + 2 * HOUR_MS);
    await app.get(FollowThrough).processDue();

    const missed = await listed(patternId);
    expect(missed.state).toBe('surfaced');
    expect(missed.configFix?.unappliedAt).not.toBeNull();
  }, 120_000);

  it('is only for people of the team', async () => {
    const { patternId } = await waiting();

    await fixedInConfig(patternId, randomUUID()).expect(404);
    expect((await listed(patternId)).state).toBe('surfaced');
  }, 120_000);
});

describe('the date of a hand fix (R8-26b)', () => {
  const hoursAgo = (hours: number) =>
    new Date(clock.now().getTime() - hours * HOUR_MS);

  // A pattern seen from 30 to 3 hours ago, at a station whose runs used the old config before it.
  const seen = async (): Promise<{
    pattern: Pattern;
    stationId: string;
  }> => {
    const found = await surfacedAtStation();

    await ranAt(found.stationId, hoursAgo(31), 'old');
    return found;
  };

  it('dates the fix at the first change since the pattern was last seen, past more than one page of runs', async () => {
    const { pattern, stationId } = await seen();
    const changedAt = hoursAgo(2);

    await patterns.add(pattern);
    await ranAt(stationId, hoursAgo(4), 'old');
    await ranAt(stationId, changedAt, 'newPrompt');
    for (let run = 1; run <= 60; run += 1) {
      await ranAt(
        stationId,
        new Date(changedAt.getTime() + run * 60_000),
        'newPrompt',
      );
    }

    const fixed = bodyOf<DetailBody>(
      await fixedInConfig(pattern.id.value).expect(200),
    );

    expect(fixed.pattern.configFix?.mergedAt).toBe(
      new Date(changedAt.getTime() - 1).toISOString(),
    );
  }, 120_000);

  it('watches without a config check when the config changed while the pattern was still being seen', async () => {
    const { pattern, stationId } = await seen();

    await patterns.add(pattern);
    await ranAt(stationId, hoursAgo(10), 'newPrompt');

    const fixed = bodyOf<DetailBody>(
      await fixedInConfig(pattern.id.value).expect(200),
    );

    expect(fixed.pattern.state).toBe('fixing');
    expect(fixed.pattern.configFix).toBeNull();
  }, 120_000);

  it('dates again a hand fix dated when it was marked, once the runs show the change before it', async () => {
    const { pattern, stationId } = await seen();
    const changedAt = hoursAgo(2);
    const markedAt = clock.now();

    await ranAt(stationId, hoursAgo(4), 'old');
    await ranAt(stationId, changedAt, 'newPrompt');
    await patterns.add(pattern.fixedInConfig(team.owner, markedAt, markedAt));

    clock.shifted(2 * HOUR_MS);
    await app.get(FollowThrough).processDue();

    expect(await listed(pattern.id.value)).toMatchObject({
      state: 'fixing',
      configFix: null,
    });

    clock.shifted(CONFIG_FIX_TAKES_EFFECT_WITHIN_MS + 2 * HOUR_MS);
    await ranAt(stationId, hoursAgo(1), 'newPrompt');
    await app.get(FollowThrough).processDue();

    expect((await listed(pattern.id.value)).state).toBe('fixing');
  }, 120_000);
});

describe('dismissing a pattern with a reason', () => {
  const dismiss = (patternId: string, body?: object) =>
    served(app)
      .post(
        `/api/teams/${team.teamId.value}/maintenance/patterns/${patternId}/dismiss`,
      )
      .set(TEST_USER_HEADER, team.owner.value)
      .send(body);

  interface Dismissed {
    readonly pattern: PatternBody & {
      readonly dismissedUntil: string | null;
      readonly dismissedReason: string | null;
    };
  }

  it('keeps why the person dismissed it, and shows it with the pattern', async () => {
    const { pattern } = await surfacedAtStation();

    await patterns.add(pattern);

    const dismissed = bodyOf<Dismissed>(
      await dismiss(pattern.id.value, {
        reason: '  An artefact of the test task mix ',
      }).expect(200),
    );

    expect(dismissed.pattern).toMatchObject({
      state: 'dismissed',
      dismissedReason: 'An artefact of the test task mix',
    });
    expect(dismissed.pattern.dismissedUntil).not.toBeNull();
    expect(await detail(pattern.id.value)).toMatchObject({
      pattern: { dismissedReason: 'An artefact of the test task mix' },
    });
  });

  it('dismisses without a reason, and refuses one that is not text or too long', async () => {
    const { pattern } = await surfacedAtStation();

    await patterns.add(pattern);

    await dismiss(pattern.id.value, { reason: 42 }).expect(400);
    await dismiss(pattern.id.value, { reason: 'x'.repeat(501) }).expect(422);

    expect(
      bodyOf<Dismissed>(await dismiss(pattern.id.value).expect(200)).pattern,
    ).toMatchObject({ state: 'dismissed', dismissedReason: null });
  });

  it('dismisses a pattern filed to a maintenance task, freeing the slot and telling the task why (DOP-39)', async () => {
    const { pattern } = await surfacedAtStation();
    const taskId = TaskId.of(randomUUID());

    await patterns.add(pattern.filed({ kind: 'task', taskId }, clock.now()));

    expect(
      bodyOf<Dismissed>(
        await dismiss(pattern.id.value, {
          reason: 'The prompt changed already',
        }).expect(200),
      ).pattern,
    ).toMatchObject({
      state: 'dismissed',
      dismissedReason: 'The prompt changed already',
    });
    expect(await patterns.find(pattern.id)).toMatchObject({
      holdsSlot: false,
      fixedIn: null,
    });
    expect(noted).toContainEqual({
      taskId: taskId.value,
      text: 'A person dismissed the pattern this task fixes: The prompt changed already',
    });
  });
});

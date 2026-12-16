import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import {
  CHANGE_JUDGE_SESSIONS,
  type ChangeJudgeSessionsPort,
} from '@replays/application/ports/change-judge-sessions.port';
import {
  JUDGES,
  type JudgesPort,
} from '@replays/application/ports/judges.port';
import { ChangeJudgingRound } from '@replays/domain/value-objects/change-judging-round.vo';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { insertRuns } from './support/ended-runs';
import { eventually } from './support/eventually';
import { requestedByTask } from './support/runs';
import * as schema from './support/schema';
import { insertStations } from './support/stations';

const COMMIT = '4f7c2a9e1b3d5f8a0c6e2b4d7f9a1c3e5b8d0f2a';
const SET_THE_JUDGE = "Set the team's judge in Terraform.";

const CAREFUL = {
  key: 'careful',
  permissions: { allow: ['read'], ask: [], deny: ['read(.env)'] },
  mcpServers: [
    {
      name: 'linear',
      command: 'npx',
      args: ['-y', 'linear-mcp'],
      env: { LINEAR_TEAM: 'core' },
    },
  ],
};

const JUDGE = {
  harness: 'claude-code',
  profile: CAREFUL.key,
  model: 'claude-opus-5-5',
  effort: 'high',
};

let app: INestApplication;
let db: DrizzleDatabase;

const http = () => served(app);

const as = (user: string) => ({
  get: (path: string) => http().get(path).set(TEST_USER_HEADER, user),
  post: (path: string, body: object) =>
    http()
      .post(path)
      .set(TEST_USER_HEADER, user)
      .set('Idempotency-Key', randomUUID())
      .send(body),
});

// A team with a line and a work station, and the people seated on it; its judge is whatever the test sets.
const aTeam = async () => {
  const workspaceId = randomUUID();
  const teamId = randomUUID();
  const owner = randomUUID();
  const slug = `judges-${teamId.slice(0, 8)}`;

  await db
    .insert(schema.user)
    .values({ id: owner, name: 'Ada', email: `${owner}@example.com` });
  await db
    .insert(schema.workspace)
    .values({ id: workspaceId, name: slug, slug });
  await db
    .insert(schema.workspaceMember)
    .values({ workspaceId, userId: owner, role: 'owner' });
  await db.insert(schema.team).values({
    id: teamId,
    workspaceId,
    key: slug,
    name: slug,
    origin: 'configuration',
  });
  await db
    .insert(schema.teamMember)
    .values({ workspaceId, teamId, userId: owner });

  const lineId = randomUUID();
  const stationId = randomUUID();

  await db.insert(schema.line).values({
    id: lineId,
    workspaceId,
    teamId,
    key: 'delivery',
    name: 'Delivery',
    replayCheck: {
      maxRegressions: 0,
      ceiling: 4,
      currency: 'USD',
      minGain: 0.05,
    },
  });
  await insertStations(db, [
    {
      id: randomUUID(),
      workspaceId,
      lineId,
      key: 'backlog',
      name: 'Backlog',
      position: 0,
      kind: 'backlog',
    },
    {
      id: stationId,
      workspaceId,
      lineId,
      key: 'build',
      name: 'Build',
      position: 1,
      kind: 'work',
      harness: 'codex',
      agentPrompt: 'Build it.',
      check: 'npm test',
      diffs: true,
    },
    {
      id: randomUUID(),
      workspaceId,
      lineId,
      key: 'completed',
      name: 'Completed',
      position: 2,
      kind: 'completed',
    },
  ]);

  return { workspaceId, teamId, owner, lineId, stationId };
};

const created = async (user: string, collection: string, body: object) => {
  const answered = await as(user).post(`/api/v1/resources/${collection}`, body);

  expect(answered.status, JSON.stringify(answered.body)).toBe(201);
};

// A codex run the team's station ended, to judge on the team's judge.
const aCodexRun = async (team: Awaited<ReturnType<typeof aTeam>>) => {
  const taskId = randomUUID();
  const runId = randomUUID();
  const at = new Date();

  await db.insert(schema.task).values({
    id: taskId,
    branch: `feat/test-${taskId}`,
    openedFrom: 'person',
    workspaceId: team.workspaceId,
    stationId: team.stationId,
    title: 'Drain the queue',
    description: 'It stalls on restart.',
    originStationId: team.stationId,
    createdById: team.owner,
    assigneeId: team.owner,
    finishedAt: at,
  });
  await insertRuns(db, {
    id: runId,
    workspaceId: team.workspaceId,
    ...requestedByTask(taskId, { teamId: team.teamId }),
    harness: 'codex',
    state: 'completed',
    exitCode: 0,
    endedAt: at,
    spec: {
      checkouts: [],
      command: { executable: 'codex-acp', args: [] },
      briefing: 'Drain the queue.',
      handover: { options: ['ship', 'review'], noteLimit: 0 },
      resume: {},
      startingPoint: true,
    },
  });

  return runId;
};

beforeAll(async () => {
  app = await openApp(undefined, { teamJudges: true });
  db = app.get<DrizzleDatabase>(DRIZZLE);
}, 60_000);

afterAll(async () => {
  await app.close();
});

describe('a team judge set in Terraform', () => {
  it('reads as the team’s judge, its profile cut to what judging needs, and judges a codex run on claude-code with its model', async () => {
    const team = await aTeam();

    await created(team.owner, `teams/${team.teamId}/harness-profiles`, CAREFUL);
    await created(team.owner, `teams/${team.teamId}/team-judges`, JUDGE);

    const reading = await app
      .get<JudgesPort>(JUDGES)
      .of(TeamId.of(team.teamId));

    if (reading.status !== 'set') {
      throw new Error(`the team's judge reads ${reading.status}`);
    }

    expect(reading.judge).toMatchObject(JUDGE);
    expect(reading.profile.key).toBe(CAREFUL.key);
    // The judge reads untrusted run output, so it keeps the profile's rules but starts none of its MCP servers.
    expect(reading.profile.rules.length).toBeGreaterThan(0);
    expect(reading.profile.mcpServers).toEqual([]);

    const judged = await aCodexRun(team);

    await app.get<ChangeJudgeSessionsPort>(CHANGE_JUDGE_SESSIONS).judge({
      workspaceId: team.workspaceId,
      judge: reading.judge,
      judgeProfile: reading.profile,
      round: ChangeJudgingRound.of({
        runId: RunId.of(judged),
        judging: 1,
        attempt: 1,
      }),
      claims: ['It drains.'],
      title: 'Drain the queue',
      description: null,
      stationRound: null,
      steps: [],
      stepsLeftOut: 0,
      hunks: [],
      hunksLeftOut: 0,
      reference: { source: 'pull-request', hunks: [], hunksLeftOut: 0 },
      guidanceRequested: false,
      blockedTools: [],
      replayed: true,
    });

    const session = await eventually(
      async () =>
        (
          await db
            .select()
            .from(schema.assistSession)
            .where(eq(schema.assistSession.basedOnRunId, judged))
        ).find((each) => each.status !== 'ordered') ?? null,
    );

    // Queued, not refused: runs took the judge's run, cut to what judging needs.
    expect(session.failure).toBeNull();
    expect(['queued', 'running']).toContain(session.status);
    expect(session.key).toMatch(/^change-judging:/);

    const run = present(
      (
        await db
          .select()
          .from(schema.run)
          .where(eq(schema.run.id, session.runId))
      )[0],
    );

    expect(run.harness).toBe('claude-code');
    expect(run.placementImage).toBeNull();
    expect(JSON.stringify(run.spec)).toContain(JUDGE.model);
  });
});

describe('a team with no judge', () => {
  it('is refused a replay check before anything starts, with the sentence that says what to do', async () => {
    const team = await aTeam();

    const answered = await as(team.owner).post(
      `/api/teams/${team.teamId}/replay-checks`,
      {
        lineId: team.lineId,
        stationKey: 'build',
        station: {
          key: 'build',
          name: 'Build',
          kind: 'work',
          harness: 'codex',
          prompt: 'Build it, with care.',
          check: 'true',
          diffs: false,
          judge: { claims: ['It builds.'] },
          passesTo: ['ship'],
        },
        reference: { commit: COMMIT, pullRequest: 42 },
      },
    );

    expect(answered.status, JSON.stringify(answered.body)).toBe(409);
    expect(JSON.stringify(answered.body)).toContain(SET_THE_JUDGE);
    expect(
      await db
        .select()
        .from(schema.replayCheck)
        .where(eq(schema.replayCheck.teamId, team.teamId)),
    ).toEqual([]);
    expect(
      await db
        .select()
        .from(schema.replay)
        .where(eq(schema.replay.workspaceId, team.workspaceId)),
    ).toEqual([]);
  });

  it('says judging is held where the station is searched and calibrated', async () => {
    const team = await aTeam();

    const answered = await as(team.owner).get(
      `/api/teams/${team.teamId}/stations/${team.stationId}/searchability`,
    );

    expect(answered.status, JSON.stringify(answered.body)).toBe(200);
    expect(bodyOf<{ judge: unknown }>(answered).judge).toEqual({
      judgedBy: null,
      heldBecause: SET_THE_JUDGE,
    });
  });
});

import { randomUUID } from 'node:crypto';

import { DetectUsagePatterns } from '@maintenance/application/services/detect-usage-patterns.service';
import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { firstOf } from '@shared-kernel/domain/item-at';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { eventually } from './support/eventually';
import * as schema from './support/schema';
import { insertStations } from './support/stations';
import { type CreatedTeam, createTeam } from './support/team';

const HOUR_MS = 60 * 60 * 1000;

interface PatternBody {
  readonly id: string;
  readonly key: string;
  readonly source: string;
  readonly detector: string | null;
  readonly type: string;
  readonly state: string;
  readonly summary: string;
  readonly seen: number;
  readonly tasks: number;
  readonly route: {
    readonly kind: string;
    readonly memoryId: string | null;
    readonly upkeepId: string | null;
  } | null;
  readonly finding: {
    readonly facts: readonly {
      readonly label: string;
      readonly value: string;
    }[];
    readonly examples: readonly {
      readonly runId: string;
      readonly beganAt: string;
      readonly note: string;
    }[];
  } | null;
  readonly settling: {
    readonly runs: number;
    readonly waitingFor: string;
  } | null;
  readonly dismissedUntil: string | null;
}

interface LineBody {
  readonly patterns: readonly PatternBody[];
}

interface DetailBody {
  readonly pattern: PatternBody;
}

let app: INestApplication;
let db: DrizzleDatabase;
let team: CreatedTeam;
let detection: DetectUsagePatterns;
let lineId: string;
let stationId: string;
let reviewId: string;
let memoryId: string;
let keptId: string;
let sharedId: string;

const ranAt = async (input: {
  stationId: string;
  memoryIds: readonly string[];
  beganAt: Date;
  taskId: string;
  accepted: boolean;
  briefed: boolean;
  agentFingerprint?: string;
}): Promise<string> => {
  const endedAt = new Date(input.beganAt.getTime() + 10 * 60 * 1000);
  const runId = `run_${randomUUID()}`;

  await db.insert(schema.runFact).values({
    runId,
    workspaceId: team.workspaceId.value,
    teamId: team.teamId.value,
    lineId,
    stationId: input.stationId,
    taskId: input.taskId,
    harness: 'claude-code',
    model: 'claude-sonnet-4-5',
    effort: 'medium',
    repositories: ['acme/api'],
    skills: [],
    fingerprint: 'a'.repeat(64),
    agentFingerprint: input.agentFingerprint ?? 'a'.repeat(64),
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
    decidingAction: input.accepted ? 'accepted' : 'sent-back',
    decidingActionAt: endedAt,
    decidingActionBy: team.owner.value,
    usageRecorded: false,
    steps: 40,
    errors: 0,
    changedLines: 12,
    dismissals: [],
    memories: {
      briefed: input.briefed ? [...input.memoryIds] : [],
      cut: [],
      read: [],
      recalled: [],
      delivered: [],
      cutThenRead: [],
      used: input.briefed,
    },
  });

  return runId;
};

const ran = async (input: {
  withIt: number;
  acceptedWith: number;
  without: number;
  acceptedWithout: number;
  at: (index: number) => Date;
  stationId?: string;
  memoryIds?: readonly string[];
}): Promise<void> => {
  for (let index = 0; index < input.withIt + input.without; index += 1) {
    const briefed = index < input.withIt;
    const position = briefed ? index : index - input.withIt;

    await ranAt({
      stationId: input.stationId ?? stationId,
      memoryIds: input.memoryIds ?? [memoryId, keptId],
      beganAt: input.at(index),
      taskId: `task_${index % 4}`,
      briefed,
      accepted:
        position < (briefed ? input.acceptedWith : input.acceptedWithout),
    });
  }
};

const memoryPattern = async (
  about: string,
  at = stationId,
): Promise<PatternBody> => {
  const line = bodyOf<LineBody>(
    await served(app)
      .get(
        `/api/teams/${team.teamId.value}/lines/${lineId}/maintenance/patterns`,
      )
      .set(TEST_USER_HEADER, team.owner.value)
      .expect(200),
  );
  const found = line.patterns.find(
    (each) =>
      each.detector === 'ineffective-memory' &&
      each.key === `usage:ineffective-memory:${at}:${about}`,
  );

  if (!found) {
    throw new Error(`no pattern about ${about} on the line`);
  }

  return found;
};

const filedNow = async (patternId: string): Promise<DetailBody> =>
  bodyOf<DetailBody>(
    await served(app)
      .post(
        `/api/teams/${team.teamId.value}/maintenance/patterns/${patternId}/file`,
      )
      .set(TEST_USER_HEADER, team.owner.value)
      .expect(200),
  );

const proposalOf = async (about: string) => {
  const found = (
    await db
      .select()
      .from(schema.memoryUpkeepProposal)
      .innerJoin(
        schema.memoryUpkeep,
        eq(schema.memoryUpkeep.id, schema.memoryUpkeepProposal.upkeepId),
      )
      .where(eq(schema.memoryUpkeep.teamId, team.teamId.value))
  ).find((each) => each.memory_upkeep_proposal.memoryIds.includes(about));

  if (!found) {
    throw new Error(`no proposal to retire ${about}`);
  }

  return found;
};

const decided = async (about: string, verb: 'approve' | 'reject') => {
  const proposal = await proposalOf(about);

  await served(app)
    .post(
      `/api/teams/${team.teamId.value}/memory-upkeep/${proposal.memory_upkeep.id}/proposals/${proposal.memory_upkeep_proposal.id}/${verb}`,
    )
    .set(TEST_USER_HEADER, team.owner.value)
    .expect(200);
};

const versionOf = async (patternId: string): Promise<number | undefined> =>
  firstOf(
    await db
      .select({ version: schema.pattern.version })
      .from(schema.pattern)
      .where(eq(schema.pattern.id, patternId)),
  )?.version;

beforeAll(async () => {
  app = await openApp();
  detection = app.get(DetectUsagePatterns);
  db = app.get(DRIZZLE);
  team = await createTeam(
    db,
    app.get(DrizzleTaskRepository),
    `memory-${randomUUID().slice(0, 8)}`,
  );
  lineId = team.line.id.value;
  stationId = randomUUID();
  await db
    .update(schema.station)
    .set({ position: 3 })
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
  reviewId = randomUUID();
  await insertStations(db, {
    id: reviewId,
    workspaceId: team.workspaceId.value,
    lineId,
    key: 'checking',
    name: 'Checking',
    position: 2,
    kind: 'work',
  });
  await db
    .update(schema.line)
    .set({
      maintenance: { enabled: true, station: 'build', maxOpen: 2, file: 'ask' },
    })
    .where(eq(schema.line.id, lineId));
  memoryId = randomUUID();
  keptId = randomUUID();
  sharedId = randomUUID();
  for (const [id, body] of [
    [sharedId, 'Run the linter before you hand over.'],
    [
      memoryId,
      'Use pnpm, not npm, in the web folder.\nThe lockfile is pnpm-lock.yaml.',
    ],
    [keptId, 'Name branches after the task.'],
  ]) {
    await db.insert(schema.memory).values({
      id,
      handle: sql`nextval('memory_handle_seq')`,
      workspaceId: team.workspaceId.value,
      kind: 'preference',
      body,
      teamId: team.teamId.value,
      paths: [],
      source: 'person',
      approvedById: team.owner.value,
      approvedAt: new Date(Date.now() - 400 * HOUR_MS),
    });
  }
});

afterAll(async () => {
  await app.close();
});

const upkeepNotice = async (upkeepId: string) =>
  firstOf(
    await db
      .select()
      .from(schema.notice)
      .where(
        and(
          eq(schema.notice.teamId, team.teamId.value),
          eq(schema.notice.subject, `memory-upkeep ${upkeepId}`),
        ),
      ),
  );

describe('maintenance of a memory with no effect', () => {
  it('surfaces a memory that does not help, proposes retiring it to the team and follows the team’s decision', async () => {
    const now = Date.now();
    await ran({
      withIt: 20,
      acceptedWith: 4,
      without: 40,
      acceptedWithout: 30,
      at: (index) => new Date(now - (100 - index) * HOUR_MS),
    });

    await detection.sweep();

    const surfaced = await memoryPattern(memoryId);
    expect(surfaced).toMatchObject({
      source: 'usage',
      type: 'memory',
      state: 'surfaced',
      seen: 20,
      tasks: 4,
      settling: null,
    });
    expect(surfaced.summary).toMatch(
      /^M-\d+ does not help runs at Implementation$/,
    );
    expect(surfaced.finding?.facts).toEqual(
      expect.arrayContaining([
        {
          label: 'Succeeded with no correction when briefed with it',
          value: '4 of 20 runs (20%)',
        },
        {
          label: 'Succeeded with no correction without it',
          value: '30 of 40 runs since it was approved (75%)',
        },
        { label: 'At best', value: '28.5 points lower, with 95% confidence' },
      ]),
    );
    expect(surfaced.finding?.examples).toHaveLength(3);
    expect(
      surfaced.finding?.examples.every(
        (each) => Date.parse(each.beganAt) < now,
      ),
    ).toBe(true);

    const version = await versionOf(surfaced.id);
    await detection.sweep();
    expect(await versionOf(surfaced.id)).toBe(version);

    const kept = await memoryPattern(keptId);

    for (const [pattern, about] of [
      [surfaced, memoryId],
      [kept, keptId],
    ] as const) {
      const filed = (await filedNow(pattern.id)).pattern;
      const proposal = await proposalOf(about);

      expect(filed).toMatchObject({
        state: 'fixing',
        route: {
          kind: 'memory-change',
          memoryId: about,
          upkeepId: proposal.memory_upkeep.id,
        },
        settling: null,
      });
      await eventually(() => upkeepNotice(proposal.memory_upkeep.id));
    }

    const proposal = await proposalOf(memoryId);
    expect(proposal.memory_upkeep_proposal).toMatchObject({
      change: 'retire',
      finding: 'no-effect',
      memoryIds: [memoryId],
      state: 'pending',
    });
    expect(proposal.memory_upkeep_proposal.reason).toMatch(
      /^M-\d+ does not help runs at Implementation\. Briefed: In 20 of the last 60 runs\. Read during the run: In 0 of the last 60 runs\.$/,
    );

    await ran({
      withIt: 20,
      acceptedWith: 0,
      without: 10,
      acceptedWithout: 10,
      at: (index) => new Date(now + (index + 1) * 60_000),
    });
    await detection.sweep();
    expect(await memoryPattern(memoryId)).toMatchObject({
      state: 'fixing',
      settling: null,
    });
    const waiting = await versionOf(surfaced.id);
    await detection.sweep();
    expect(await versionOf(surfaced.id)).toBe(waiting);

    await decided(memoryId, 'approve');
    await eventually(async () =>
      (await proposalOf(memoryId)).memory_upkeep_proposal.state === 'applied'
        ? true
        : undefined,
    );
    expect(
      firstOf(
        await db
          .select({ status: schema.memory.status })
          .from(schema.memory)
          .where(eq(schema.memory.id, memoryId)),
      )?.status,
    ).toBe('retired');
    await decided(keptId, 'reject');
    const rejected = (await proposalOf(keptId)).memory_upkeep_proposal;

    await detection.sweep();
    expect((await memoryPattern(memoryId)).state).toBe('resolved');

    const dismissed = await memoryPattern(keptId);
    expect(dismissed).toMatchObject({ state: 'dismissed', route: null });
    expect(Date.parse(dismissed.dismissedUntil ?? '')).toBe(
      (rejected.decidedAt?.getTime() ?? 0) + 90 * 24 * HOUR_MS,
    );
    expect(
      firstOf(
        await db
          .select({
            by: schema.pattern.dismissedBy,
            dismissed: schema.pattern.dismissedCount,
            closed: schema.pattern.closedCount,
          })
          .from(schema.pattern)
          .where(eq(schema.pattern.id, dismissed.id)),
      ),
    ).toEqual({ by: team.owner.value, dismissed: 1, closed: 0 });

    await detection.sweep();
    expect((await memoryPattern(keptId)).state).toBe('dismissed');
    const again = await versionOf(dismissed.id);
    await detection.sweep();
    expect(await versionOf(dismissed.id)).toBe(again);
  }, 120_000);

  it('follows the team’s decision on a memory at every station that found it', async () => {
    const start = Date.now() + 2 * HOUR_MS;

    for (const at of [stationId, reviewId]) {
      await ran({
        withIt: 20,
        acceptedWith: 4,
        without: 40,
        acceptedWithout: 30,
        at: (index) => new Date(start + index * 60_000),
        stationId: at,
        memoryIds: [sharedId],
      });
    }

    await detection.sweep();
    const atBuild = await memoryPattern(sharedId);
    expect(atBuild.state).toBe('surfaced');
    expect((await memoryPattern(sharedId, reviewId)).state).toBe('surfaced');

    await filedNow(atBuild.id);
    await detection.sweep();
    expect((await memoryPattern(sharedId)).state).toBe('fixing');
    expect((await memoryPattern(sharedId, reviewId)).state).toBe('watching');

    await decided(sharedId, 'reject');
    const rejected = (await proposalOf(sharedId)).memory_upkeep_proposal;
    const heldUntil = (rejected.decidedAt?.getTime() ?? 0) + 90 * 24 * HOUR_MS;
    await detection.sweep();

    for (const at of [stationId, reviewId]) {
      const dismissed = await memoryPattern(sharedId, at);

      expect(dismissed.state).toBe('dismissed');
      expect(Date.parse(dismissed.dismissedUntil ?? '')).toBe(heldUntil);
      expect(
        firstOf(
          await db
            .select({
              by: schema.pattern.dismissedBy,
              dismissed: schema.pattern.dismissedCount,
            })
            .from(schema.pattern)
            .where(eq(schema.pattern.id, dismissed.id)),
        ),
      ).toEqual({ by: team.owner.value, dismissed: 1 });
    }

    const held = (await memoryPattern(sharedId, reviewId)).id;
    const version = await versionOf(held);
    await detection.sweep();
    expect(await versionOf(held)).toBe(version);
  }, 120_000);

  it('judges a memory on the runs a person corrected, against the station’s runs from before it on the same agent setup', async () => {
    const glossaryId = randomUUID();
    const correctedId = randomUUID();
    const approvedAt = Date.now() - 50 * HOUR_MS;

    await db
      .update(schema.station)
      .set({ position: 4 })
      .where(
        and(
          eq(schema.station.lineId, lineId),
          eq(schema.station.kind, 'completed'),
        ),
      );
    await insertStations(db, {
      id: glossaryId,
      workspaceId: team.workspaceId.value,
      lineId,
      key: 'glossary',
      name: 'Glossary',
      position: 3,
      kind: 'work',
    });
    await db.insert(schema.memory).values({
      id: correctedId,
      handle: sql`nextval('memory_handle_seq')`,
      workspaceId: team.workspaceId.value,
      kind: 'preference',
      body: 'Glossary entries for acronyms leave out the API section.',
      teamId: team.teamId.value,
      paths: [],
      source: 'person',
      approvedById: team.owner.value,
      approvedAt: new Date(approvedAt),
    });

    const on = (input: {
      at: number;
      task: string;
      briefed: boolean;
      agentFingerprint?: string;
    }) =>
      ranAt({
        stationId: glossaryId,
        memoryIds: [correctedId],
        beganAt: new Date(input.at),
        taskId: input.task,
        accepted: true,
        briefed: input.briefed,
        agentFingerprint: input.agentFingerprint,
      });

    await on({
      at: approvedAt - 45 * HOUR_MS,
      task: 'task_glossary_other_setup',
      briefed: false,
      agentFingerprint: 'b'.repeat(64),
    });
    for (let index = 0; index < 30; index += 1) {
      await on({
        at: approvedAt - (30 - index) * HOUR_MS,
        task: `task_glossary_before_${index}`,
        briefed: false,
      });
    }
    for (let index = 0; index < 2; index += 1) {
      await on({
        at: approvedAt + (index + 1) * 60_000,
        task: `task_glossary_unbriefed_${index}`,
        briefed: false,
      });
    }
    for (let index = 0; index < 20; index += 1) {
      const runId = await on({
        at: approvedAt + (index + 10) * 60_000,
        task: `task_glossary_${index}`,
        briefed: true,
      });

      if (index < 16) {
        await db.insert(schema.correction).values({
          id: randomUUID(),
          workspaceId: team.workspaceId.value,
          teamId: team.teamId.value,
          lineId,
          stationId: glossaryId,
          taskId: `task_glossary_${index}`,
          runId,
          source: 'message',
          key: 'note:1',
          text: 'Every entry needs an `## In the API` section, acronyms included.',
          notePosition: 1,
          authorId: team.owner.value,
          at: new Date(approvedAt + (index + 11) * 60_000),
          // A message counts against its run once classified as a mistake.
          verdict: 'pattern',
          patterns: [
            {
              key: 'acronym-api-section',
              summary: 'Acronym entries leave out the API section.',
              type: 'station',
            },
          ],
        });
      }
    }

    await detection.sweep();

    expect(
      (await memoryPattern(correctedId, glossaryId)).finding?.facts,
    ).toEqual(
      expect.arrayContaining([
        {
          label: 'Succeeded with no correction when briefed with it',
          value: '4 of 20 runs (20%)',
        },
        {
          label: 'Succeeded with no correction without it',
          value:
            '32 of 32 runs (100%): 2 since it was approved, 30 before it on the same agent setup',
        },
        {
          label: 'Compared over time',
          value:
            '30 runs without it began before it was approved, so other changes since then may account for part of the difference',
        },
      ]),
    );
  }, 120_000);
});

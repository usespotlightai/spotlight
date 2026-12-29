import { randomUUID } from 'node:crypto';

import {
  LINES,
  type LinesPort,
  type MaintainedLine,
} from '@maintenance/application/ports/lines.port';
import {
  ROUTES,
  type RoutesPort,
  type SearchProgress,
  type SearchRoute,
} from '@maintenance/application/ports/routes.port';
import {
  type FiledMaintenanceTask,
  WORK,
  type WorkPort,
} from '@maintenance/application/ports/work.port';
import { FollowThrough } from '@maintenance/application/services/follow-through.service';
import { PatternLinking } from '@maintenance/application/services/pattern-linking.service';
import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { aToolCallPattern } from '@maintenance/domain/aggregates/usage-pattern.fake-spec';
import {
  PATTERNS,
  type PatternRepository,
} from '@maintenance/domain/repositories/pattern.repository';
import type { INestApplication } from '@nestjs/common';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { eventually } from './support/eventually';
import { insertReader } from './support/reader';
import * as schema from './support/schema';
import { type CreatedTeam, createTeam } from './support/team';
import { writtenMeanwhile } from './support/written-meanwhile';

const REASON = 'Same failing command, bash, on the same tasks';

const STATION = {
  id: StationId.of(randomUUID()),
  name: 'Glossary',
  prompt: null,
  delivers: 'itself' as const,
  deliveryNote: null,
};

interface PatternBody {
  readonly id: string;
  readonly state: string;
  readonly type: string;
  readonly filesTo: string;
  readonly linkRoute: string | null;
  readonly waitingReason: string | null;
  readonly searchEnd: { readonly reason: string } | null;
  readonly route: { readonly taskId: string | null } | null;
  readonly link: { readonly patternId: string; readonly reason: string } | null;
  readonly linked: readonly {
    readonly id: string;
    readonly reason: string | null;
    readonly lead: boolean;
  }[];
}

const filed: FiledMaintenanceTask[] = [];

const work = partial<WorkPort>({
  file: async (task) => {
    filed.push(task);
    return TaskId.of(randomUUID());
  },
  completedTask: async () => null,
  handBackAwaited: async () => null,
  task: async () => null,
  taskNames: async () => new Map(),
});

let maintained: MaintainedLine | null = null;

// The station searches maintenance asked for, and where the replays say each ask is.
const asked: SearchRoute[] = [];
const progress = new Map<string, SearchProgress>();

const routes = partial<RoutesPort>({
  search: async (route) => {
    asked.push(route);
    return { outcome: 'requested' };
  },
  progress: async (ask) =>
    progress.get(ask.patternId.value) ?? { state: 'gone' },
  withdraw: async () => {},
});

const lines: LinesPort = {
  line: async (lineId) =>
    maintained?.id.equals(lineId) === true ? maintained : null,
  all: async () => (maintained ? [maintained] : []),
  countOfTeam: async () => 1,
};

let app: INestApplication;
let team: CreatedTeam;
let patterns: PatternRepository;

// A failing call of one command and the retry loop on it, at one station, on the same tasks: one cause.
const oneCause = async (
  command = 'bash',
): Promise<{ failing: Pattern; loop: Pattern }> => {
  const tasks = [1, 2, 3, 4].map(() => `task_${randomUUID()}`);
  const place = {
    workspaceId: team.workspaceId,
    teamId: team.teamId,
    lineId: team.line.id,
  };
  const failing = aToolCallPattern({
    id: randomUUID(),
    detector: 'failing-tool-call',
    command,
    tasks,
    // Surfaced first, so it leads.
    at: new Date(Date.now() - 60_000),
    station: STATION.id.value,
    place,
  });
  const loop = aToolCallPattern({
    id: randomUUID(),
    detector: 'retry-loop',
    command,
    tasks,
    at: new Date(),
    station: STATION.id.value,
    place,
  });

  await patterns.add(failing);
  await patterns.add(loop);

  return { failing, loop };
};

const patternOf = async (id: string): Promise<PatternBody> =>
  bodyOf<{ pattern: PatternBody }>(
    await served(app)
      .get(`/api/teams/${team.teamId.value}/maintenance/patterns/${id}`)
      .set(TEST_USER_HEADER, team.owner.value)
      .expect(200),
  ).pattern;

const lineWith = (files: boolean): MaintainedLine => ({
  id: team.line.id,
  workspaceId: team.workspaceId,
  teamId: team.teamId,
  name: 'Lab',
  repositories: ['acme/api'],
  enabled: true,
  files,
  searches: false,
  maxOpen: 2,
  searchMaxOpen: 1,
  needsStation: false,
  stationWarning: null,
  stationDelivers: null,
  station: STATION,
  stations: [STATION],
  source: null,
});

beforeAll(async () => {
  app = await openApp((module) =>
    module
      .overrideProvider(WORK)
      .useValue(work)
      .overrideProvider(LINES)
      .useValue(lines)
      .overrideProvider(ROUTES)
      .useValue(routes),
  );
  patterns = app.get<PatternRepository>(PATTERNS);
  team = await createTeam(
    app.get(DRIZZLE),
    app.get(DrizzleTaskRepository),
    `linked-patterns-${randomUUID().slice(0, 8)}`,
  );
});

afterAll(async () => {
  await app.close();
});

describe('patterns of one cause (R7-7)', () => {
  it('links them, shows why, and files them once, into one task', async () => {
    maintained = lineWith(true);
    const before = filed.length;
    const { failing, loop } = await oneCause();

    await eventually(async () =>
      (
        await Promise.all([failing, loop].map((each) => patterns.find(each.id)))
      ).every((each) => each?.state === 'filed'),
    );

    const lead = await patternOf(failing.id.value);
    const follower = await patternOf(loop.id.value);

    expect(filed.length - before).toBe(1);
    expect(follower.link).toMatchObject({
      patternId: failing.id.value,
      reason: REASON,
    });
    expect(follower.route?.taskId).toBe(lead.route?.taskId);
    expect(lead.linked).toEqual([
      {
        id: loop.id.value,
        summary: loop.summary,
        state: 'filed',
        reason: REASON,
        lead: false,
      },
    ]);
    expect(filed[filed.length - 1].description).toContain(
      '## The same cause, also seen as',
    );
  });

  it('lets a person unlink a pattern, which is never linked again', async () => {
    maintained = lineWith(false);
    const { failing, loop } = await oneCause('npm test');
    const linking = app.get(PatternLinking);

    await linking.linked(team.line.id);
    expect((await patternOf(loop.id.value)).link?.reason).toBe(
      'Same failing command, npm test, on the same tasks',
    );

    const reader = await insertReader(app.get(DRIZZLE), team.workspaceId);
    for (const [person, mayChange] of [
      [reader, false],
      [team.owner.value, true],
    ] as const) {
      const read = await served(app)
        .get(
          `/api/teams/${team.teamId.value}/maintenance/patterns/${loop.id.value}`,
        )
        .set(TEST_USER_HEADER, person)
        .expect(200);

      expect(read.body).toMatchObject({ source: 'usage', mayChange });
    }

    const refused = await served(app)
      .post(
        `/api/teams/${team.teamId.value}/maintenance/patterns/${loop.id.value}/unlink`,
      )
      .set(TEST_USER_HEADER, reader)
      .expect(403);
    expect(JSON.stringify(refused.body)).toContain(
      'Only members of the team and workspace admins can unlink its patterns.',
    );
    expect((await patternOf(loop.id.value)).link).not.toBeNull();

    const unlinked = bodyOf<{ pattern: PatternBody }>(
      await served(app)
        .post(
          `/api/teams/${team.teamId.value}/maintenance/patterns/${loop.id.value}/unlink`,
        )
        .set(TEST_USER_HEADER, team.owner.value)
        .expect(200),
    ).pattern;

    await linking.linked(team.line.id);

    expect(unlinked.link).toBeNull();
    expect((await patternOf(loop.id.value)).link).toBeNull();
    expect((await patternOf(failing.id.value)).linked).toEqual([]);

    await served(app)
      .post(
        `/api/teams/${team.teamId.value}/maintenance/patterns/${loop.id.value}/unlink`,
      )
      .set(TEST_USER_HEADER, team.owner.value)
      .expect(422);
  });
});

describe('patterns of one cause across a station search (R9)', () => {
  it('sends the link to one station search, says why, and settles each when the search ends', async () => {
    maintained = lineWith(false);
    const tasks = [1, 2, 3, 4].map(() => `task_${randomUUID()}`);
    const place = {
      workspaceId: team.workspaceId,
      teamId: team.teamId,
      lineId: team.line.id,
    };
    const failing = aToolCallPattern({
      id: randomUUID(),
      detector: 'failing-tool-call',
      command: 'docs-lint',
      tasks,
      at: new Date(Date.now() - 60_000),
      station: STATION.id.value,
      place,
    });
    // The station prompt asks for the loop, so it goes to a station search, and leads.
    const loop = aToolCallPattern({
      id: randomUUID(),
      detector: 'retry-loop',
      command: 'docs-lint',
      tasks,
      at: new Date(),
      station: STATION.id.value,
      place,
      promptAsks: 'Repeat the docs lint until it passes.',
    });

    await patterns.add(failing);
    await patterns.add(loop);
    await app.get(PatternLinking).linked(team.line.id);

    const route =
      'One station search, since one cause is in the station config';
    const before = await patternOf(failing.id.value);

    expect(before.link?.patternId).toBe(loop.id.value);
    expect(before.filesTo).toBe('search');
    expect(before.linkRoute).toBe(route);
    expect((await patternOf(loop.id.value)).linkRoute).toBe(route);

    await served(app)
      .post(
        `/api/teams/${team.teamId.value}/maintenance/patterns/${failing.id.value}/file`,
      )
      .set(TEST_USER_HEADER, team.owner.value)
      .send({})
      .expect(200);

    const searched = asked.filter((each) => each.lineId.equals(team.line.id));

    expect(searched.map((each) => each.patternId.value)).toEqual([
      loop.id.value,
    ]);
    expect(searched[0].hypothesis).toContain(failing.summary);
    expect((await patterns.find(failing.id))?.searchAsk.value).toBe(
      loop.id.value,
    );
    expect(
      (
        await Promise.all(
          [failing, loop].map((each) => patternOf(each.id.value)),
        )
      ).map((each) => each.state),
    ).toEqual(['fixing', 'fixing']);

    const ended = 'The search found nothing better than the live config.';
    progress.set(loop.id.value, {
      state: 'ended',
      reason: ended,
      waitsFor: 'team',
      comparedOn: null,
      handOver: null,
    });
    await app.get(FollowThrough).searchSettled(team.workspaceId);

    for (const each of [failing, loop]) {
      const after = await patternOf(each.id.value);

      expect([after.state, after.searchEnd?.reason]).toEqual([
        'surfaced',
        ended,
      ]);
    }
  });
});

describe('patterns of one fault with Spotlight’s own tools (R11-P3-22)', () => {
  it('sends a failing gh pr create to the station search of the handover refused for the missing pull request, on other tasks', async () => {
    maintained = { ...lineWith(false), searches: true };
    const place = {
      workspaceId: team.workspaceId,
      teamId: team.teamId,
      lineId: team.line.id,
    };
    const tasksOf = () => [1, 2, 3].map(() => `task_${randomUUID()}`);
    const handover = aToolCallPattern({
      id: randomUUID(),
      detector: 'failing-tool-call',
      command: 'spotlight handover',
      error:
        'the task has no pull request, and this station opens it. Open it with `spotlight tools call pull-request`',
      tasks: tasksOf(),
      at: new Date(Date.now() - 60_000),
      station: STATION.id.value,
      place,
    });
    const gh = aToolCallPattern({
      id: randomUUID(),
      detector: 'failing-tool-call',
      command: 'gh pr create',
      error: 'To get started with GitHub CLI, please run: gh auth login',
      tasks: tasksOf(),
      at: new Date(),
      station: STATION.id.value,
      place,
    });

    await patterns.add(handover);
    await patterns.add(gh);
    await app.get(PatternLinking).linked(team.line.id);

    const follower = await patternOf(gh.id.value);

    expect([follower.type, follower.filesTo, follower.link]).toEqual([
      'station',
      'search',
      expect.objectContaining({
        patternId: handover.id.value,
        reason:
          'Same fault: the runs do not open the pull request through Spotlight',
      }),
    ]);
    expect(follower.linkRoute).toBe(
      'One station search, as all are about its config',
    );
    expect(follower.waitingReason).toBeNull();
  });

  it('finds a pattern dismissed as its pull requests closed by that task, until the dismissal ends or the task is left', async () => {
    maintained = lineWith(false);
    const now = new Date();
    const taskId = TaskId.of(randomUUID());
    const closed = aToolCallPattern({
      id: randomUUID(),
      detector: 'failing-tool-call',
      command: `lint-${randomUUID().slice(0, 6)}`,
      tasks: [1, 2, 3].map(() => `task_${randomUUID()}`),
      at: now,
      station: STATION.id.value,
      place: {
        workspaceId: team.workspaceId,
        teamId: team.teamId,
        lineId: team.line.id,
      },
    })
      .filed({ kind: 'task', taskId }, now)
      .followed([{ merged: false, closed: true }], now);
    const idsOf = (found: readonly Pattern[]) =>
      found.map((each) => each.id.value);

    await patterns.add(closed);

    const found = await patterns.allClosedIn(taskId);

    expect(idsOf(found)).toEqual([closed.id.value]);

    const [kept] = found;

    if (!kept.dismissal) {
      throw new Error('the pattern is not dismissed');
    }
    expect(kept.closedTask).toEqual(taskId);
    expect(await patterns.allFixedIn(taskId)).toEqual([]);
    expect(idsOf(await patterns.closedInTasks(now))).toContain(kept.id.value);
    expect(
      idsOf(await patterns.closedInTasks(kept.dismissal.until)),
    ).not.toContain(kept.id.value);

    await patterns.save(kept.keptTaskLeft());

    expect(await patterns.allClosedIn(taskId)).toEqual([]);
    expect(idsOf(await patterns.closedInTasks(now))).not.toContain(
      kept.id.value,
    );
  });

  it('says why a surfaced pattern waits when the line routes nothing of its kind', async () => {
    maintained = lineWith(false);
    const { failing } = await oneCause(`lint-${randomUUID().slice(0, 6)}`);

    expect((await patternOf(failing.id.value)).waitingReason).toBe(
      'The line does not file tasks by itself, so it waits for you to file one.',
    );
  });
});

describe('a linked pattern whose lead a person dismissed', () => {
  it.each([
    { goesTo: 'task', promptAsks: undefined },
    { goesTo: 'search', promptAsks: 'Repeat the check until it passes.' },
  ])(
    'goes to a $goesTo of its own when a person files it',
    async ({ goesTo, promptAsks }) => {
      maintained = { ...lineWith(false), maxOpen: 20 };
      const command = `check-${goesTo}`;
      const tasks = [1, 2, 3, 4].map(() => `task_${randomUUID()}`);
      const [lead, linked] = [60_000, 0].map((ago) =>
        aToolCallPattern({
          id: randomUUID(),
          detector: ago > 0 ? 'failing-tool-call' : 'retry-loop',
          command,
          tasks,
          at: new Date(Date.now() - ago),
          station: STATION.id.value,
          place: {
            workspaceId: team.workspaceId,
            teamId: team.teamId,
            lineId: team.line.id,
          },
          promptAsks,
        }),
      );

      await patterns.add(lead);
      await patterns.add(linked);
      await app.get(PatternLinking).linked(team.line.id);
      expect((await patternOf(linked.id.value)).link?.patternId).toBe(
        lead.id.value,
      );

      const settled = async (id: string, action: 'dismiss' | 'file') =>
        served(app)
          .post(
            `/api/teams/${team.teamId.value}/maintenance/patterns/${id}/${action}`,
          )
          .set(TEST_USER_HEADER, team.owner.value)
          .send({})
          .expect(200);
      const before = { asked: asked.length, filed: filed.length };

      await settled(lead.id.value, 'dismiss');
      await settled(linked.id.value, 'file');

      expect(
        asked.slice(before.asked).map((each) => each.patternId.value),
      ).toEqual(goesTo === 'search' ? [linked.id.value] : []);
      expect(filed.length - before.filed).toBe(goesTo === 'task' ? 1 : 0);
      expect((await patternOf(lead.id.value)).state).toBe('dismissed');
      expect((await patternOf(linked.id.value)).state).toBe(
        goesTo === 'task' ? 'filed' : 'fixing',
      );
    },
  );
});

// Filing and unlinking lock the patterns of the line before they read them, so they wait for the other writer and go on from what it wrote: neither has to try again.
describe('a person’s change that waits for another writer of the pattern', () => {
  const postedMeanwhile = (pattern: Pattern, action: 'file' | 'unlink') =>
    writtenMeanwhile(
      app.get(DRIZZLE),
      (tx) =>
        tx
          .update(schema.pattern)
          .set({ version: sql`${schema.pattern.version} + 1` })
          .where(eq(schema.pattern.id, pattern.id.value)),
      // The lock on the patterns of the line. Its statement is longer than what the database shows of it.
      'select "id"%',
      async () =>
        served(app)
          .post(
            `/api/teams/${team.teamId.value}/maintenance/patterns/${pattern.id.value}/${action}`,
          )
          .set(TEST_USER_HEADER, team.owner.value)
          .expect(200),
    );

  it('files the pattern into one task', async () => {
    // Room for one more task than the tests before may have left open.
    maintained = { ...lineWith(false), maxOpen: 10 };
    const { failing } = await oneCause('make check');
    const before = filed.length;

    await postedMeanwhile(failing, 'file');

    expect(filed.length - before).toBe(1);
    expect((await patternOf(failing.id.value)).state).toBe('filed');
  });

  it('asks for one station search', async () => {
    maintained = lineWith(false);
    const loop = aToolCallPattern({
      id: randomUUID(),
      detector: 'retry-loop',
      command: 'spell-check',
      tasks: [1, 2, 3, 4].map(() => `task_${randomUUID()}`),
      at: new Date(),
      station: STATION.id.value,
      place: {
        workspaceId: team.workspaceId,
        teamId: team.teamId,
        lineId: team.line.id,
      },
      promptAsks: 'Repeat the spell check until it passes.',
    });

    await patterns.add(loop);
    await postedMeanwhile(loop, 'file');

    expect(asked.filter((each) => each.patternId.equals(loop.id))).toHaveLength(
      1,
    );
  });

  it('unlinks the pattern', async () => {
    maintained = lineWith(false);
    const { loop } = await oneCause('make docs');

    await app.get(PatternLinking).linked(team.line.id);
    expect((await patternOf(loop.id.value)).link).not.toBeNull();
    await postedMeanwhile(loop, 'unlink');

    expect((await patternOf(loop.id.value)).link).toBeNull();
  });
});

import { randomUUID } from 'node:crypto';

import { WORKSPACE_CONNECTIONS } from '@github/application/ports/workspace-connections.port';
import { Line } from '@lines/domain/aggregates/line.aggregate';
import { BUILT_IN_LINES } from '@lines/domain/services/built-in-lines';
import { LineRepositoryConfig } from '@lines/domain/value-objects/line-repository-config.vo';
import { DrizzleLineRepository } from '@lines/infrastructure/persistence/drizzle/repositories/line.repository';
import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { changeActorIn } from '@shared-kernel/domain/value-objects/change-actor.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineRole } from '@shared-kernel/domain/value-objects/line-role.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { Task } from '@work/domain/aggregates/task.aggregate';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { eventually } from './support/eventually';
import { deleteRunnersOf } from './support/runners';
import { aDispatch } from './support/runs';
import * as schema from './support/schema';
import { mapOf, projectStations } from './support/stations';
import { createTeam } from './support/team';

let app: INestApplication;
let db: DrizzleDatabase;
let team: Awaited<ReturnType<typeof createTeam>>;
let line: LineMap;
let tasks: DrizzleTaskRepository;

const stationKeyed = (key: string) => {
  const station = line.stationKeyed(StationKey.of(key));

  if (!station) {
    throw new Error(`the Delivery line has no ${key} station`);
  }

  return station;
};

// A task its agent finished at Code Review, after a run there, and after a run at each of `earlier` before it.
const finishedInReview = async (
  earlier: readonly string[] = [],
): Promise<Task> => {
  const added = Task.add({
    line,
    at: stationKeyed('code-review').id,
    title: TaskTitle.of('Move the health endpoint'),
    rank: TaskRank.of('i'),
    now: new Date(),
    newId: () => randomUUID(),
  });
  const finished = Task.rehydrate({ ...added, finishedAt: new Date() });

  await tasks.add(finished);
  await db.insert(schema.dispatch).values(
    [...earlier, 'code-review'].map((key, at, all) =>
      aDispatch({
        runId: `${key}-${finished.id.value}`,
        workspaceId: team.workspaceId.value,
        teamId: team.teamId.value,
        taskId: finished.id.value,
        stationId: stationKeyed(key).id.value,
        orderedAt: new Date(Date.now() - (all.length - at) * 60_000),
        endedAt: new Date(Date.now() - (all.length - at) * 60_000 + 30_000),
      }),
    ),
  );

  return finished;
};

const correctionsOf = (task: Task) =>
  db
    .select()
    .from(schema.correction)
    .where(eq(schema.correction.taskId, task.id.value));

const settledCorrectionsOf = async (task: Task) => {
  const found = await eventually(async () => {
    const rows = await correctionsOf(task);

    return rows.length > 0 && rows.every((row) => row.source === 'sent-back')
      ? rows
      : null;
  });

  // A second correction would come from the same events, which are handled by now.
  await new Promise((resolve) => setTimeout(resolve, 1_000));

  expect(await correctionsOf(task)).toHaveLength(found.length);

  return found;
};

// The line's runs check out a repository, which needs a workspace connected to GitHub.
const connectedToGitHub = { isConnected: async () => true };

beforeAll(async () => {
  app = await openApp((module) =>
    module.overrideProvider(WORKSPACE_CONNECTIONS).useValue(connectedToGitHub),
  );
  db = app.get(DRIZZLE);
  tasks = app.get(DrizzleTaskRepository);
  team = await createTeam(db, tasks, `sent-back-${randomUUID().slice(0, 8)}`);

  const delivery = BUILT_IN_LINES.find(
    (each) => each.role?.equals(LineRole.DELIVERY) === true,
  );

  if (!delivery) {
    throw new Error('Spotlight ships no delivery line');
  }

  const created = Line.create({
    by: changeActorIn(),
    workspaceId: team.workspaceId,
    teamId: team.teamId,
    line: {
      ...delivery,
      repositories: [LineRepositoryConfig.of(Repository.of('acme/api'))],
    },
    harness: HarnessId.of('claude-code'),
    newId: () => randomUUID(),
  });
  await app.get(DrizzleLineRepository).add(created);
  await projectStations(
    db,
    created.stations.map((each) => each.id.value),
  );
  line = mapOf(created);
}, 60_000);

afterAll(async () => {
  await deleteRunnersOf(db, team.workspaceId.value);
  await app.close();
});

describe('a person sending finished work back (e2e, DOP-31)', () => {
  it('records the reason given with a move, as the web sends it, once and as said by the person', async () => {
    const task = await finishedInReview();
    const reason = 'RUNBOOK still describes the old endpoint, update it';

    await served(app)
      .post(
        `/api/teams/${team.teamId.value}/lines/${line.id.value}/tasks/${task.id.value}/move`,
      )
      .set(TEST_USER_HEADER, team.owner.value)
      .send({
        stationId: stationKeyed('implementation').id.value,
        revision: task.revision.value,
        reason,
      })
      .expect(200);

    const [correction] = await settledCorrectionsOf(task);

    expect(correction).toMatchObject({
      source: 'sent-back',
      text: reason,
      authorId: team.owner.value,
      stationId: stationKeyed('code-review').id.value,
    });
  });

  it('records a message that sends the work back once, as a send-back', async () => {
    const task = await finishedInReview();
    const message = 'The README still names the old endpoint.';

    await served(app)
      .post(`/api/teams/${team.teamId.value}/tasks/${task.id.value}/messages`)
      .set(TEST_USER_HEADER, team.owner.value)
      .send({ body: message })
      .expect(200);

    const [correction] = await settledCorrectionsOf(task);

    expect(correction).toMatchObject({
      source: 'sent-back',
      text: message,
      authorId: team.owner.value,
    });
  });
});

describe('a person sending work back from a review station (e2e, DOP-70)', () => {
  it('gives the correction to the run of the station the work went back to', async () => {
    const task = await finishedInReview(['spec', 'implementation']);

    await served(app)
      .post(
        `/api/teams/${team.teamId.value}/lines/${line.id.value}/tasks/${task.id.value}/move`,
      )
      .set(TEST_USER_HEADER, team.owner.value)
      .send({
        stationId: stationKeyed('implementation').id.value,
        revision: task.revision.value,
        reason: 'RUNBOOK still describes the old endpoint, update it',
      })
      .expect(200);

    const [correction] = await settledCorrectionsOf(task);

    expect(correction).toMatchObject({
      source: 'sent-back',
      stationId: stationKeyed('implementation').id.value,
      runId: `implementation-${task.id.value}`,
    });
  });
});

describe('an agent ending a corrected task without a pull request (e2e)', () => {
  it('has the corrections of the task sorted, though nobody accepted it', async () => {
    const task = await finishedInReview();

    await served(app)
      .post(`/api/teams/${team.teamId.value}/tasks/${task.id.value}/messages`)
      .set(TEST_USER_HEADER, team.owner.value)
      .send({ body: 'The README still names the old endpoint.' })
      .expect(200);
    await settledCorrectionsOf(task);

    const sentBack = await tasks.find(task.id);

    if (!sentBack) {
      throw new Error('the task is gone');
    }

    const groupingsOfTask = () =>
      db
        .select({ decided: schema.taskGrouping.decided })
        .from(schema.taskGrouping)
        .where(eq(schema.taskGrouping.taskId, task.id.value));
    expect(await groupingsOfTask()).toEqual([]);

    const run = RunId.of(randomUUID());
    await tasks.save(
      Task.rehydrate({
        ...sentBack,
        stationId: stationKeyed('code-review').id,
        currentRunId: null,
        finishedAt: null,
      })
        .assignRun(run, line)
        .finishHere(run, line, {
          line,
          voice: Voice.station(run),
          body: TaskNoteBody.of('The README names the new endpoint now.'),
          at: new Date(),
        }),
    );

    expect(
      await eventually(async () => {
        const found = await groupingsOfTask();

        return found.length > 0 ? found : null;
      }),
    ).toEqual([{ decided: false }]);
  });
});

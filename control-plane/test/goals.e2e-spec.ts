import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import {
  TRANSACTION,
  type TransactionPort,
} from '@shared-kernel/application/ports/transaction.port';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import {
  GOAL_PROGRESS,
  type GoalProgressPort,
} from '@work/application/ports/goal-progress.port';
import { Goal } from '@work/domain/aggregates/goal.aggregate';
import { Task } from '@work/domain/aggregates/task.aggregate';
import {
  GOAL_REPOSITORY,
  type GoalRepository,
} from '@work/domain/repositories/goal.repository';
import { AgentStart } from '@work/domain/value-objects/agent-start.vo';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { GoalBudget } from '@work/domain/value-objects/goal-budget.vo';
import { GoalId } from '@work/domain/value-objects/goal-id.vo';
import { GoalTerms } from '@work/domain/value-objects/goal-terms.vo';
import { GoalText } from '@work/domain/value-objects/goal-text.vo';
import { GoalTitle } from '@work/domain/value-objects/goal-title.vo';
import { deliveryLineOf } from '@work/domain/value-objects/line-map.fake-spec';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { aDispatch } from './support/runs';
import * as schema from './support/schema';
import { insertStations } from './support/stations';
import { createTeam } from './support/team';

interface GoalBody {
  readonly id: string;
  readonly state: string;
  readonly terms: {
    readonly doneWhen: string;
    readonly lineIds: readonly string[];
    readonly budgetDollars: number;
  };
  readonly wantedTerms: GoalBody['terms'] | null;
  readonly tasks: readonly { readonly id: string; readonly state: string }[];
  readonly spentDollars: number;
  readonly unpricedRuns: number;
  readonly canDecide: boolean;
}

let app: INestApplication;
let db: DrizzleDatabase;
let goals: GoalRepository;
let tasks: DrizzleTaskRepository;
let team: Awaited<ReturnType<typeof createTeam>>;
let line: LineMap;
let stranger: string;

const http = () => served(app);

const base = () => `/api/teams/${team.teamId.value}/goals`;

const termsOf = (budget: number) =>
  GoalTerms.of({
    doneWhen: GoalText.of('what done means', 'Nobody is locked out.'),
    lines: [line.id],
    budget: GoalBudget.of(budget),
  });

const proposed = async (): Promise<Goal> => {
  const goal = Goal.propose({
    id: GoalId.of(randomUUID()),
    workspaceId: team.workspaceId,
    teamId: team.teamId,
    agent: AgentId.of(randomUUID()),
    chatId: ChatId.of(randomUUID()),
    proposedBy: RunId.of('run_1'),
    title: GoalTitle.of('Fix sign-in'),
    terms: termsOf(50),
    plan: GoalText.of('a plan', 'First the login.'),
    at: new Date(),
  });
  await goals.add(goal);

  return goal;
};

const read = async (id: string, viewer = team.owner.value) =>
  bodyOf<GoalBody>(
    await http()
      .get(`${base()}/${id}`)
      .set(TEST_USER_HEADER, viewer)
      .expect(200),
  );

const decide = (
  id: string,
  what: string,
  body: object = {},
  by = team.owner.value,
) =>
  http().post(`${base()}/${id}/${what}`).set(TEST_USER_HEADER, by).send(body);

beforeAll(async () => {
  app = await openApp();
  db = app.get(DRIZZLE);
  goals = app.get(GOAL_REPOSITORY);
  tasks = app.get(DrizzleTaskRepository);
  team = await createTeam(db, tasks, `goals-${randomUUID().slice(0, 8)}`);
  line = deliveryLineOf({
    workspaceId: team.workspaceId,
    teamId: team.teamId,
    newId: () => randomUUID(),
  });
  await db.insert(schema.line).values({
    id: line.id.value,
    workspaceId: line.workspaceId.value,
    teamId: line.teamId.value,
    key: line.key.value,
    name: line.name.value,
  });
  await insertStations(
    db,
    line.stations.map((each) => ({
      id: each.id.value,
      workspaceId: line.workspaceId.value,
      lineId: line.id.value,
      key: each.key.value,
      name: each.name.value,
      position: each.position,
      kind: each.kind,
    })),
  );
  stranger = `user_${randomUUID()}`;
  await db.insert(schema.user).values({
    id: stranger,
    name: stranger,
    email: `${stranger}@example.com`,
  });
}, 60_000);

afterAll(async () => {
  await app.close();
});

describe('the goals of a team', () => {
  it('approves only the terms that the person read', async () => {
    const goal = await proposed();
    const seen = (await read(goal.id.value)).terms;

    await decide(goal.id.value, 'approve', {
      ...seen,
      budgetDollars: 10,
    }).expect(409);
    expect((await read(goal.id.value)).state).toBe('proposed');

    await decide(goal.id.value, 'approve', seen).expect(204);
    expect((await read(goal.id.value)).state).toBe('active');
    await decide(goal.id.value, 'dismiss').expect(409);
  });

  it('keeps the approved terms until a person approves others', async () => {
    const goal = await proposed();
    await decide(
      goal.id.value,
      'approve',
      (await read(goal.id.value)).terms,
    ).expect(204);
    await goals.save(
      present(await goals.find(goal.id)).askFor(termsOf(80), new Date()),
    );

    const asked = await read(goal.id.value);
    expect(asked.terms.budgetDollars).toBe(50);
    expect(asked.wantedTerms?.budgetDollars).toBe(80);

    await decide(goal.id.value, 'terms/approve', {
      ...asked.wantedTerms,
    }).expect(204);
    expect(await read(goal.id.value)).toMatchObject({
      terms: { budgetDollars: 80 },
      wantedTerms: null,
    });
  });

  it('stops and reopens', async () => {
    const goal = await proposed();
    await decide(
      goal.id.value,
      'approve',
      (await read(goal.id.value)).terms,
    ).expect(204);

    await decide(goal.id.value, 'stop').expect(204);
    expect((await read(goal.id.value)).state).toBe('stopped');
    await decide(goal.id.value, 'reopen').expect(204);
    expect((await read(goal.id.value)).state).toBe('active');
  });

  it('shows its tasks, and still counts one that somebody deleted', async () => {
    const goal = await proposed();
    const task = Task.add({
      line,
      at: line.backlog.id,
      title: TaskTitle.of('Limit the gateway'),
      rank: TaskRank.of('i'),
      startedByAgent: AgentStart.forGoal(
        SpeakingAgent.of({ id: goal.agent.value, name: 'Juno' }),
        goal.id,
        team.owner,
      ),
      now: new Date(),
      newId: () => randomUUID(),
    });
    await tasks.add(task);
    await goals.noteTask(goal.id, task.id);

    expect((await read(goal.id.value)).tasks.map((each) => each.id)).toEqual([
      task.id.value,
    ]);
    expect((await goals.ofTask(task.id))?.id.value).toBe(goal.id.value);

    expect((await read(goal.id.value)).tasks[0]).toMatchObject({
      state: 'open',
      openPullRequests: [],
    });

    await db.insert(schema.dispatch).values(
      aDispatch({
        runId: randomUUID(),
        workspaceId: team.workspaceId.value,
        teamId: team.teamId.value,
        taskId: task.id.value,
        stationId: line.backlog.id.value,
        endedAt: new Date(),
      }),
    );
    await tasks.remove(
      present(await tasks.find(task.id)).deleted(line, new Date(), team.owner),
    );

    const after = await read(goal.id.value);
    expect(after.tasks).toEqual([]);
    expect(after.unpricedRuns).toBe(1);
  });

  it('lets nobody stop it while its agent starts a task', async () => {
    const goal = await proposed();
    await decide(
      goal.id.value,
      'approve',
      (await read(goal.id.value)).terms,
    ).expect(204);

    const seen: string[] = [];
    let stopping: Promise<unknown> = Promise.resolve();
    await app.get<TransactionPort>(TRANSACTION).inTransaction(async () => {
      await goals.findUnchanging(goal.id);
      stopping = decide(goal.id.value, 'stop').then(({ status }) => {
        seen.push(`stopped ${status}`);
      });
      await new Promise((resolve) => setTimeout(resolve, 300));
      seen.push('started');
    });
    await stopping;

    expect(seen).toEqual(['started', 'stopped 204']);
  });

  it('lets one steer of a task go after the other', async () => {
    const goal = await proposed();
    const task = Task.add({
      line,
      at: line.backlog.id,
      title: TaskTitle.of('Limit the gateway'),
      rank: TaskRank.of('i'),
      now: new Date(),
      newId: () => randomUUID(),
    });
    await tasks.add(task);
    const order: string[] = [];
    const steer = (name: string) =>
      app.get<TransactionPort>(TRANSACTION).inTransaction(async () => {
        await tasks.findToChange(task.id);
        order.push(name);
        await new Promise((resolve) => setTimeout(resolve, 150));
        await goals.findUnchanging(goal.id);
        order.push(name);
      });

    await Promise.all([steer('a'), steer('b')]);

    expect(order[0]).toBe(order[1]);
    expect(order[2]).toBe(order[3]);
  });

  it('notes no task for a goal that is gone', async () => {
    const goal = await proposed();
    await goals.remove(present(await goals.find(goal.id)));

    await goals.noteTask(goal.id, TaskId.of(randomUUID()));
    expect(await goals.find(goal.id)).toBeNull();
  });

  it('is unknown outside the team', async () => {
    const goal = await proposed();

    await http()
      .get(`${base()}/${goal.id.value}`)
      .set(TEST_USER_HEADER, stranger)
      .expect(404);
    await decide(goal.id.value, 'stop', {}, stranger).expect(404);
    expect(
      bodyOf(
        await http().get(base()).set(TEST_USER_HEADER, stranger).expect(200),
      ),
    ).toEqual([]);
  });

  it('goes with its agent', async () => {
    const goal = await proposed();

    await goals.remove(present(await goals.find(goal.id)));

    expect(await goals.find(goal.id)).toBeNull();
    expect(
      (await app.get<GoalProgressPort>(GOAL_PROGRESS).of(goal.id)).tasks,
    ).toEqual([]);
    expect(await goals.ofTask(TaskId.of(randomUUID()))).toBeNull();
  });
});

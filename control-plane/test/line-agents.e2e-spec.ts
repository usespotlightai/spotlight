import { randomUUID } from 'node:crypto';

import { Agent } from '@agents/domain/aggregates/agent.aggregate';
import { Routine } from '@agents/domain/aggregates/routine.aggregate';
import { AGENT_REPOSITORY } from '@agents/domain/repositories/agent.repository';
import {
  ROUTINE_REPOSITORY,
  type RoutineRepository,
} from '@agents/domain/repositories/routine.repository';
import { AgentName } from '@agents/domain/value-objects/agent-name.vo';
import { AgentRole } from '@agents/domain/value-objects/agent-role.vo';
import { AgentRoster } from '@agents/domain/value-objects/agent-roster.vo';
import { RoutineDefinition } from '@agents/domain/value-objects/routine-definition.vo';
import { RoutineId } from '@agents/domain/value-objects/routine-id.vo';
import { RoutineTrigger } from '@agents/domain/value-objects/routine-trigger.vo';
import { CronRoutineCalendar } from '@agents/infrastructure/calendar/cron-routine-calendar';
import { DrizzleAgents } from '@agents/infrastructure/persistence/drizzle/repositories/agent.repository';
import { WORKSPACE_CONNECTIONS } from '@github/application/ports/workspace-connections.port';
import { teamAccess } from '@identity/application/ports/workspace-access.fake-spec';
import {
  DELIVERY_REACTIONS,
  type DeliveryReactionsPort,
} from '@integrations/application/ports/delivery-reactions.port';
import { ChooseDefaultAgentCommand } from '@lines/application/commands/choose-default-agent.command';
import { ChooseDefaultAgentHandler } from '@lines/application/commands/handlers/choose-default-agent.handler';
import {
  LINE_READER,
  type LineReaderPort,
} from '@lines/application/ports/line-reader.port';
import { Line } from '@lines/domain/aggregates/line.aggregate';
import { BUILT_IN_LINES } from '@lines/domain/services/built-in-lines';
import { DefaultAgent } from '@lines/domain/value-objects/default-agent.vo';
import { LineRepositoryConfig } from '@lines/domain/value-objects/line-repository-config.vo';
import { DrizzleLineRepository } from '@lines/infrastructure/persistence/drizzle/repositories/line.repository';
import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { TranslatedDomainError } from '@shared-kernel/application/errors/translated-domain-error';
import {
  CLOCK,
  type ClockPort,
} from '@shared-kernel/application/ports/clock.port';
import {
  TRANSACTION,
  type TransactionPort,
} from '@shared-kernel/application/ports/transaction.port';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import {
  actorFor,
  changeActorIn,
} from '@shared-kernel/domain/value-objects/change-actor.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineRole } from '@shared-kernel/domain/value-objects/line-role.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import {
  type Happened,
  REVIEW_MARK,
  REVIEW_ROLE,
} from '@work/application/contracts/happenings.contract';
import { PassOnTasksOfDeletedAgent } from '@work/application/events/handlers/pass-on-tasks-of-deleted-agent.handler';
import {
  HAPPENING_ORIGINS,
  type HappeningOriginsPort,
} from '@work/application/ports/happening-origins.port';
import {
  HAPPENING_REACTIONS,
  type HappeningReactionsPort,
} from '@work/application/ports/happening-reactions.port';
import {
  LINE_MAPS,
  type LineMapsPort,
} from '@work/application/ports/line-maps.port';
import { FollowedTasks } from '@work/application/services/followed-tasks.service';
import { REACTED } from '@work/application/services/happenings-reaction';
import { LineAgents } from '@work/application/services/line-agents.service';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { AgentStart } from '@work/domain/value-objects/agent-start.vo';
import { ApprovalNeeded } from '@work/domain/value-objects/approval-needed.vo';
import { ApprovalSubject } from '@work/domain/value-objects/approval-subject.vo';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { MessagePosition } from '@work/domain/value-objects/message-position.vo';
import { ProposalOrigin } from '@work/domain/value-objects/proposal-origin.vo';
import { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { ToolCall } from '@work/domain/value-objects/tool-call.vo';
import { ToolInputs } from '@work/domain/value-objects/tool-inputs.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { DrizzleAgentCausedTasks } from '@work/infrastructure/persistence/drizzle/readers/agent-caused-tasks.reader';
import { DrizzleFollowedTasksReader } from '@work/infrastructure/persistence/drizzle/readers/followed-tasks.reader';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp } from './support/app';
import { eventually } from './support/eventually';
import { deleteRunnersOf } from './support/runners';
import * as schema from './support/schema';
import { projectStations } from './support/stations';
import { type CreatedTeam, createTeam } from './support/team';

const MADE = { by: changeActorIn(), at: new Date('2026-12-30T09:00:00.000Z') };

let app: INestApplication;
let tasks: DrizzleTaskRepository;
const teams: CreatedTeam[] = [];

const db = () => app.get<DrizzleDatabase>(DRIZZLE);

const juno = async ({
  workspaceId,
  teamId,
}: CreatedTeam): Promise<SpeakingAgent> => {
  const id = AgentId.of(randomUUID());

  await app.get<DrizzleAgents>(AGENT_REPOSITORY).save(
    Agent.add({
      ...MADE,
      id,
      workspaceId,
      teamId,
      name: AgentName.of('Juno'),
      role: AgentRole.of(''),
      look: null,
      harnesses: [],
      roster: AgentRoster.of([]),
      standing: { actsOnTeam: true, isAdmin: true, isMember: true },
    }),
  );

  return SpeakingAgent.of({ id: id.value, name: 'Juno' });
};

const teamWithLine = async (defaultAgent: string | null) => {
  const team = await createTeam(
    db(),
    tasks,
    `line-agent-${randomUUID().slice(0, 8)}`,
  );
  teams.push(team);

  const opening = present(
    BUILT_IN_LINES.find((each) => each.role?.equals(LineRole.DELIVERY)),
  );
  const created = Line.create({
    by: changeActorIn(),
    workspaceId: team.workspaceId,
    teamId: team.teamId,
    line: {
      ...opening,
      repositories: [LineRepositoryConfig.of(Repository.of('acme/widgets'))],
    },
    harness: HarnessId.of('claude-code'),
    newId: () => randomUUID(),
  });
  const line = Line.rehydrate({
    ...created,
    repositories: created.repositories.entries,
    defaultAgent: defaultAgent === null ? null : DefaultAgent.of(defaultAgent),
  });

  await app.get(DrizzleLineRepository).add(line);
  await projectStations(
    db(),
    line.stations.map((each) => each.id.value),
  );

  return { team, line };
};

const issueOf = (thread: string): Happened => {
  const marks = [{ kind: 'sentry.issue', value: thread }];

  return {
    happening: 'sentry.issue.created',
    summary: 'Sentry has a new issue.',
    answers: false,
    state: 'raised',
    correlationKeys: { branch: null, marks },
    facts: { issue: thread },
    message: null,
    ourOwn: false,
    opens: {
      lineRole: 'delivery',
      station: null,
      title: 'Uploads fail',
      description: null,
      assignEmail: null,
      marks,
    },
  };
};

const taskOfIssue = async (thread: string): Promise<Task> => {
  const [row] = await db()
    .select({ id: schema.taskMark.taskId })
    .from(schema.taskMark)
    .where(eq(schema.taskMark.value, thread));

  return present(await tasks.find(TaskId.of(present(row).id)));
};

const openedFromOutside = async (team: CreatedTeam, thread: string) => {
  expect(
    await app
      .get<HappeningReactionsPort>(HAPPENING_REACTIONS)
      .react(team.workspaceId, team.teamId, [issueOf(thread)], randomUUID()),
  ).toEqual(REACTED);

  return taskOfIssue(thread);
};

beforeAll(async () => {
  app = await openApp((module) =>
    module
      .overrideProvider(WORKSPACE_CONNECTIONS)
      .useValue({ isConnected: async () => true }),
  );
  tasks = app.get(DrizzleTaskRepository);
}, 60_000);

afterAll(async () => {
  for (const team of teams) {
    await deleteRunnersOf(db(), team.workspaceId.value);
  }

  await app.close();
});

const causedByAnAgent = (team: CreatedTeam, thread: string) =>
  new DrizzleAgentCausedTasks(db()).anyWith(team.workspaceId, null, [
    { kind: 'sentry.issue', value: thread },
  ]);

const passOnTasksOf = (agent: SpeakingAgent) =>
  new PassOnTasksOfDeletedAgent(
    new DrizzleFollowedTasksReader(db()),
    tasks,
    app.get<LineMapsPort>(LINE_MAPS),
    app.get(LineAgents),
    app.get<TransactionPort>(TRANSACTION),
    app.get<ClockPort>(CLOCK),
  ).passOn(agent.id);

describe('the default agent of a line (e2e)', () => {
  it('is stored with the line', async () => {
    const { line } = await teamWithLine('juno');
    const lines = app.get(DrizzleLineRepository);
    const stored = present(await lines.find(line.id));

    expect(stored.defaultAgent?.key).toBe('juno');

    await lines.save(
      Line.rehydrate({
        ...stored,
        repositories: stored.repositories.entries,
        defaultAgent: DefaultAgent.of('ada'),
      }),
    );

    expect((await lines.find(line.id))?.defaultAgent?.key).toBe('ada');
  });

  it('looks after a task that something outside opens, and it stays no task of its own', async () => {
    const { team } = await teamWithLine('juno');
    const agent = await juno(team);
    const thread = randomUUID();
    const task: Task = await openedFromOutside(team, thread);

    expect(task.follower).toEqual(agent);
    expect(task).toMatchObject({
      isFollowedForLine: true,
      followerOnlyAnswers: true,
      isLedFromOutside: true,
    });
    // The routines of agents still wake up for what happens to it.
    expect(await causedByAnAgent(team, thread)).toBe(false);

    await tasks.save(task.handedTo(agent, new Date()));

    const given = present(await tasks.find(task.id));

    expect(given.follower).toEqual(agent);
    expect(given.isFollowedForLine).toBe(false);
    expect(await causedByAnAgent(team, thread)).toBe(true);
  });

  it('has all its tools for a task of a person, and still not when nothing tells what led to a task', async () => {
    const { team, line } = await teamWithLine('juno');
    const agent = await juno(team);
    const map = present(await app.get<LineMapsPort>(LINE_MAPS).find(line.id));
    const byAPerson = Task.add({
      line: map,
      at: map.backlog.id,
      title: TaskTitle.of('Fix the login'),
      rank: TaskRank.of('i'),
      now: new Date(),
      newId: () => randomUUID(),
    }).followedForLine(agent);

    await tasks.add(
      byAPerson.askedAbout(
        {
          line: map,
          body: TaskNoteBody.of('Do what I say.'),
          at: new Date(),
          voice: Voice.station(),
          fromOutside: true,
        },
        null,
      ),
    );

    expect(present(await tasks.find(byAPerson.id))).toMatchObject({
      isFollowedForLine: true,
      followerOnlyAnswers: false,
      isLedFromOutside: false,
      tellsTextFromOutside: true,
    });

    await db()
      .update(schema.task)
      .set({ ledFromOutside: null })
      .where(eq(schema.task.id, byAPerson.id.value));

    expect(present(await tasks.find(byAPerson.id)).isLedFromOutside).toBeNull();
  });

  it('is chosen by an admin of the workspace, and shows on the line', async () => {
    const { team, line } = await teamWithLine(null);
    const lines = app.get(DrizzleLineRepository);
    const choosing = new ChooseDefaultAgentHandler(
      teamAccess(team.teamId),
      lines,
    );
    const choose = (agent: string | null) =>
      choosing.execute(
        new ChooseDefaultAgentCommand(
          team.teamId.value,
          line.id.value,
          actorFor(team.owner.value),
          agent,
        ),
      );
    const shown = async () =>
      (await app.get<LineReaderPort>(LINE_READER).ofTeam(team.teamId)).find(
        (each) => each.id === line.id.value,
      )?.defaultAgent;

    expect(await choose('juno')).toBe('chosen');
    expect(await shown()).toBe('juno');
    expect(await choose(null)).toBe('chosen');
    expect(await shown()).toBeNull();
    expect(present(await lines.find(line.id)).stations).toHaveLength(
      line.stations.length,
    );
  });

  it('is not saved on a line with a repository that cannot be read, which keeps it', async () => {
    const { team, line } = await teamWithLine(null);
    const stored = () =>
      db()
        .select({ repository: schema.lineRepository.repository })
        .from(schema.lineRepository)
        .where(eq(schema.lineRepository.lineId, line.id.value));

    await db()
      .update(schema.lineRepository)
      .set({ repository: 'not a repository' })
      .where(eq(schema.lineRepository.lineId, line.id.value));

    await expect(
      new ChooseDefaultAgentHandler(
        teamAccess(team.teamId),
        app.get(DrizzleLineRepository),
      ).execute(
        new ChooseDefaultAgentCommand(
          team.teamId.value,
          line.id.value,
          actorFor(team.owner.value),
          'juno',
        ),
      ),
    ).rejects.toThrow(TranslatedDomainError);
    expect(await stored()).toEqual([{ repository: 'not a repository' }]);
  });

  it('hears in a routine which open task of its team an outside event is about', async () => {
    const { team } = await teamWithLine('juno');
    const elsewhere = await teamWithLine(null);
    const agent = await juno(team);
    const thread = randomUUID();
    const waitsFor = (event: string) =>
      app.get<RoutineRepository>(ROUTINE_REPOSITORY).save(
        Routine.declare({
          id: RoutineId.of(randomUUID()),
          agent: {
            id: AgentId.of(agent.id.value),
            workspaceId: team.workspaceId,
            teamId: team.teamId,
          },
          definition: RoutineDefinition.of({
            key: event.replaceAll(/[._]/gu, '-'),
            trigger: RoutineTrigger.event({ event }),
            instruction: 'Look for the cause.',
          }),
          version: 1,
          at: new Date(),
          calendar: new CronRoutineCalendar(),
        }),
      );
    const delivered = async (happened: Happened) => {
      expect(
        await app
          .get<DeliveryReactionsPort>(DELIVERY_REACTIONS)
          .react(team.workspaceId, team.teamId, [happened], randomUUID()),
      ).toBeNull();
    };
    const heard = async () =>
      (
        await db()
          .select({ happened: schema.wakeUpCause.happened })
          .from(schema.wakeUpCause)
          .where(eq(schema.wakeUpCause.agentId, agent.id.value))
      ).map(({ happened }) => [happened?.event, happened?.tasks]);

    await waitsFor('sentry.issue.created');
    await waitsFor('github.pull_request.opened');
    await delivered(issueOf(thread));

    const opened = await taskOfIssue(thread);

    expect(await heard()).toEqual([
      ['sentry.issue.created', [opened.id.value]],
    ]);

    const pullRequest = `https://github.com/acme/api/pull/${thread}`;

    await delivered({
      happening: 'github.pull_request.opened',
      summary: 'A pull request opened.',
      answers: false,
      state: 'raised',
      correlationKeys: {
        branch: null,
        marks: [{ kind: REVIEW_MARK, value: pullRequest }],
      },
      message: null,
      ourOwn: true,
      opens: {
        lineRole: REVIEW_ROLE,
        station: null,
        title: 'Fix uploads',
        description: null,
        assignEmail: null,
        marks: [{ kind: REVIEW_MARK, value: pullRequest }],
        review: {
          trigger: 'opened',
          pullRequest,
          author: null,
          outside: false,
          draft: false,
          branch: opened.branch.value,
        },
      },
    });

    expect(await heard()).toContainEqual([
      'github.pull_request.opened',
      [opened.id.value],
    ]);

    const origins = app.get<HappeningOriginsPort>(HAPPENING_ORIGINS);
    const { correlationKeys } = issueOf(thread);

    expect(
      await origins.openTasksOf(team.workspaceId, [correlationKeys]),
    ).toEqual([{ id: opened.id, teamId: team.teamId }]);
    expect(
      await origins.openTasksOf(elsewhere.team.workspaceId, [correlationKeys]),
    ).toEqual([]);
    expect(
      await origins.openTasksOf(team.workspaceId, [
        { branch: null, marks: [] },
      ]),
    ).toEqual([]);

    await db()
      .update(schema.task)
      .set({ finishedAt: new Date() })
      .where(eq(schema.task.id, opened.id.value));

    expect(
      await origins.openTasksOf(team.workspaceId, [correlationKeys]),
    ).toEqual([]);
  });

  it('wakes up to say what it thinks of an approval, which people have at once', async () => {
    const { team, line } = await teamWithLine('juno');
    const agent = await juno(team);
    const opened = await openedFromOutside(team, randomUUID());
    const map = present(await app.get<LineMapsPort>(LINE_MAPS).find(line.id));
    const run = opened.currentRunId ?? RunId.of(randomUUID());
    const working = opened.running ? opened : opened.assignRun(run, map);

    await tasks.save(
      working.clearFor(
        ApprovalSubject.toolCall(
          ToolCall.of(Tool.of('linear.comment'), ToolInputs.of({ body: 'x' })),
        ),
        ApprovalNeeded.of('linear.comment', 'It posts publicly.', null),
        {
          line: map,
          body: TaskNoteBody.of('Approve linear.comment?'),
          at: new Date(),
          voice: Voice.station(run),
        },
        run,
        null,
      ).task,
    );

    const asked = present(await tasks.find(opened.id));
    const cause = await eventually(async () => {
      const [found] = await db()
        .select({
          kind: schema.wakeUpCause.kind,
          instruction: schema.wakeUpCause.instruction,
        })
        .from(schema.wakeUp)
        .innerJoin(
          schema.wakeUpCause,
          eq(schema.wakeUpCause.wakeUpId, schema.wakeUp.id),
        )
        .where(eq(schema.wakeUp.agentId, agent.id.value));

      return found;
    });

    expect(asked.firstResponder).toBeNull();
    expect(cause.kind).toBe('view-asked');
    expect(cause.instruction).toContain('Approve linear.comment?');
    expect(cause.instruction).toContain('only they can decide on it');
  });

  it('gets the open tasks of a deleted agent, and leaves its finished ones', async () => {
    const { team } = await teamWithLine('juno');
    const agent = await juno(team);
    const milo = SpeakingAgent.of({ id: randomUUID(), name: 'Milo' });
    const opened = await openedFromOutside(team, randomUUID());
    const finished = await openedFromOutside(team, randomUUID());

    await tasks.save(opened.handedTo(milo, new Date()));
    await tasks.save(finished.handedTo(milo, new Date()));
    await db()
      .update(schema.task)
      .set({ finishedAt: new Date() })
      .where(eq(schema.task.id, finished.id.value));

    const followed = new DrizzleFollowedTasksReader(db());

    expect(await followed.openOf(milo.id)).toEqual([
      {
        id: opened.id,
        forLine: false,
        asksItsAgent: false,
      },
    ]);

    await passOnTasksOf(milo);

    const left = present(await tasks.find(opened.id));

    expect(left.follower).toEqual(agent);
    expect(left.isFollowedForLine).toBe(true);
    expect(await followed.openOf(milo.id)).toEqual([]);
    expect(await followed.openOf(agent.id)).toEqual([
      { id: opened.id, forLine: true, asksItsAgent: false },
    ]);
    expect(
      await app.get(FollowedTasks).overviewFor(agent.id, team.teamId),
    ).toMatchObject({
      more: 0,
      tasks: [
        {
          id: opened.id.value,
          title: 'Uploads fail',
          state: 'works',
          line: 'delivery',
          pullRequests: [],
        },
      ],
    });
  });

  it('leaves what an agent caused as such once that agent is deleted, also where its chat is gone', async () => {
    const { team, line } = await teamWithLine('juno');
    const milo = SpeakingAgent.of({ id: randomUUID(), name: 'Milo' });

    await juno(team);

    const map = present(await app.get<LineMapsPort>(LINE_MAPS).find(line.id));
    const added = async (more: Partial<Parameters<typeof Task.add>[0]>) => {
      const task = Task.add({
        line: map,
        at: map.backlog.id,
        title: TaskTitle.of('Back off'),
        rank: TaskRank.of('i'),
        now: new Date(),
        newId: () => randomUUID(),
        ...more,
      });

      await tasks.add(task);

      return task;
    };
    const started = await added({ startedByAgent: AgentStart.onItsOwn(milo) });
    const proposed = await added({
      createdBy: team.owner,
      proposedBy: milo,
      ledFromOutside: false,
      proposedIn: ProposalOrigin.inChat({
        chatId: ChatId.of(randomUUID()),
        position: MessagePosition.of(1),
      }),
    });

    await passOnTasksOf(milo);

    for (const { id, branch } of [started, proposed]) {
      expect(present(await tasks.find(id)).isFollowedForLine).toBe(true);
      expect(
        await new DrizzleAgentCausedTasks(db()).anyWith(
          team.workspaceId,
          branch.value,
          [],
        ),
      ).toBe(true);
    }
  });

  it('is only one of the line’s own team', async () => {
    const { team } = await teamWithLine('juno');

    await juno((await teamWithLine(null)).team);

    expect((await openedFromOutside(team, randomUUID())).follower).toBeNull();
  });

  it('looks after nothing on a line that names no agent', async () => {
    const { team } = await teamWithLine(null);

    await juno(team);

    expect((await openedFromOutside(team, randomUUID())).follower).toBeNull();
  });
});

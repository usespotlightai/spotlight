import { randomUUID } from 'node:crypto';

import { Agent } from '@agents/domain/aggregates/agent.aggregate';
import { AGENT_REPOSITORY } from '@agents/domain/repositories/agent.repository';
import { AgentName } from '@agents/domain/value-objects/agent-name.vo';
import { AgentRole } from '@agents/domain/value-objects/agent-role.vo';
import { AgentRoster } from '@agents/domain/value-objects/agent-roster.vo';
import type { DrizzleAgents } from '@agents/infrastructure/persistence/drizzle/repositories/agent.repository';
import { Line } from '@lines/domain/aggregates/line.aggregate';
import { BUILT_IN_LINES } from '@lines/domain/services/built-in-lines';
import { LineRepositoryConfig } from '@lines/domain/value-objects/line-repository-config.vo';
import { DrizzleLineRepository } from '@lines/infrastructure/persistence/drizzle/repositories/line.repository';
import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { changeActorIn } from '@shared-kernel/domain/value-objects/change-actor.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineRole } from '@shared-kernel/domain/value-objects/line-role.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import {
  LINE_MAPS,
  type LineMapsPort,
} from '@work/application/ports/line-maps.port';
import { ChangeTasksOnRequest } from '@work/application/services/change-tasks-on-request.service';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import { Task } from '@work/domain/aggregates/task.aggregate';
import {
  CHAT_REPOSITORY,
  type ChatRepository,
} from '@work/domain/repositories/chat.repository';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { ChatSetup } from '@work/domain/value-objects/chat-setup.vo';
import { ChatTitle } from '@work/domain/value-objects/chat-title.vo';
import { MessagePosition } from '@work/domain/value-objects/message-position.vo';
import type { RequestedChange } from '@work/domain/value-objects/requested-change';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp } from './support/app';
import { deleteRunnersOf } from './support/runners';
import { projectStations } from './support/stations';
import { type CreatedTeam, createTeam } from './support/team';

describe('what an agent changes because a person told it to (e2e)', () => {
  let app: INestApplication;
  let tasks: DrizzleTaskRepository;
  const teams: CreatedTeam[] = [];
  const db = () => app.get<DrizzleDatabase>(DRIZZLE);

  beforeAll(async () => {
    app = await openApp();
    tasks = app.get(DrizzleTaskRepository);
  }, 60_000);

  afterAll(async () => {
    for (const team of teams) {
      await deleteRunnersOf(db(), team.workspaceId.value);
    }

    await app.close();
  });

  const told = async (writes: (team: CreatedTeam) => UserId | null) => {
    const team = await createTeam(
      db(),
      tasks,
      `on-request-${randomUUID().slice(0, 8)}`,
    );
    const agent = AgentId.of(randomUUID());
    const opening = present(
      BUILT_IN_LINES.find((each) => each.role?.equals(LineRole.DELIVERY)),
    );
    const line = Line.create({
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

    teams.push(team);
    await app.get(DrizzleLineRepository).add(line);
    await projectStations(
      db(),
      line.stations.map((each) => each.id.value),
    );
    await app.get<DrizzleAgents>(AGENT_REPOSITORY).save(
      Agent.add({
        by: changeActorIn(),
        at: new Date(),
        id: agent,
        workspaceId: team.workspaceId,
        teamId: team.teamId,
        name: AgentName.of('Juno'),
        role: AgentRole.of(''),
        look: null,
        harnesses: [],
        roster: AgentRoster.of([]),
        standing: { actsOnTeam: true, isAdmin: true, isMember: true },
      }),
    );

    const map = present(await app.get<LineMapsPort>(LINE_MAPS).find(line.id));
    const task = Task.add({
      line: map,
      at: present(map.stationKeyed(StationKey.of('implementation'))).id,
      title: TaskTitle.of('Fix the login'),
      rank: TaskRank.of('i'),
      now: new Date(),
      newId: () => randomUUID(),
    });
    const author = writes(team);
    const main = Chat.openMain({
      workspaceId: team.workspaceId,
      teamId: team.teamId,
      agent,
      title: ChatTitle.of('Juno'),
      now: new Date(),
      newId: () => randomUUID(),
    });
    const run = RunId.of(randomUUID());
    const chat = (
      author
        ? main.addMessage({
            by: author,
            body: ChatMessageBody.of('Do it'),
            at: new Date(),
          })
        : main
    ).assignRun(
      run,
      new Date(),
      ChatSetup.of({
        harness: HarnessId.of('claude-code'),
        model: null,
        effort: null,
        repositories: [],
      }),
    );

    await tasks.add(task);
    await app.get<ChatRepository>(CHAT_REPOSITORY).add(chat);

    return {
      team,
      does: async (change: RequestedChange) => {
        await app.get(ChangeTasksOnRequest).change({
          chatId: chat.id,
          runId: run,
          agentId: agent,
          task: task.id,
          change,
          station: null,
          message: MessagePosition.of(author ? 1 : 0),
        });

        return present(await tasks.find(task.id));
      },
      // On a run that Runs does not know, as one that ended meanwhile.
      works: () => tasks.save(task.assignRun(RunId.of(randomUUID()), map)),
      stored: async () => present(await tasks.find(task.id)),
    };
  };

  it('holds, resumes and closes the task in the name of who asked, and the task says so', async () => {
    const { team, does } = await told(({ owner }) => owner);
    const held = await does('hold');

    expect(held.openHold?.by).toEqual(team.owner);
    expect(held.assignee).toEqual(team.owner);
    expect(
      held.notes.some((note) =>
        note.body.value.endsWith('asked Juno to put this task on hold.'),
      ),
    ).toBe(true);
    expect((await does('resume')).openHold).toBeNull();
    expect((await does('close')).finished).toBe(true);
  });

  it('leaves nothing on the task when its run cannot be stopped', async () => {
    const { does, stored, works } = await told(({ owner }) => owner);

    await works();
    await expect(does('stop')).rejects.toThrow('not found');
    expect((await stored()).notes).toHaveLength(0);
  });

  it('changes nothing when nobody wrote to its run', async () => {
    const { does, stored } = await told(() => null);

    await expect(does('close')).rejects.toThrow('Nobody wrote to you');
    expect((await stored()).notes).toHaveLength(0);
  });
});

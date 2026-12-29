import { randomUUID } from 'node:crypto';

import type { PersonReaderPort } from '@identity/application/ports/person-reader.port';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { InboxScope } from '@work/application/ports/inbox-reader.port';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { AgentStart } from '@work/domain/value-objects/agent-start.vo';
import { FIRST_RESPONSE_MS } from '@work/domain/value-objects/first-responder.vo';
import { deliveryLineOf } from '@work/domain/value-objects/line-map.fake-spec';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';
import { TaskFailure } from '@work/domain/value-objects/task-failure.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { everybodyActs } from '@work/domain/value-objects/team-actors.fake-spec';
import { TeamActors } from '@work/domain/value-objects/team-actors.vo';
import { TeamMembers } from '@work/domain/value-objects/team-members.vo';
import { TeamStanding } from '@work/domain/value-objects/team-standing.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { DrizzleAgentTasksReader } from '@work/infrastructure/persistence/drizzle/readers/agent-tasks.reader';
import { DrizzleInboxReader } from '@work/infrastructure/persistence/drizzle/readers/inbox.reader';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';
import { runReadModelIn } from './support/run-facts';
import * as schema from './support/schema';
import { insertStations } from './support/stations';
import { createTeam } from './support/team';

const NOW = new Date('2026-12-27T09:00:00.000Z');
const JUNO = SpeakingAgent.of({ id: 'agent_juno', name: 'Juno' });
const MILO = SpeakingAgent.of({ id: 'agent_milo', name: 'Milo' });

let database: TestDatabase;
let tasks: DrizzleTaskRepository;
let reader: DrizzleInboxReader;
let line: LineMap;
let member: UserId;

beforeAll(async () => {
  database = await openDatabase('agent_answers_first');
  const context = new DrizzleContext(database.db);

  tasks = new DrizzleTaskRepository(context, { dispatch: async () => {} });
  reader = new DrizzleInboxReader(
    database.db,
    partial<PersonReaderPort>({ findMany: async () => new Map() }),
    runReadModelIn(context),
  );

  const team = await createTeam(
    database.db,
    tasks,
    `first-${randomUUID().slice(0, 8)}`,
  );
  member = team.owner;
  line = deliveryLineOf({
    workspaceId: team.workspaceId,
    teamId: team.teamId,
    harness: HarnessId.of('dev'),
    newId: () => randomUUID(),
  });

  await database.db.insert(schema.line).values({
    id: line.id.value,
    workspaceId: line.workspaceId.value,
    teamId: line.teamId.value,
    key: line.key.value,
    name: line.name.value,
  });
  await insertStations(
    database.db,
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
}, 60_000);

afterAll(async () => {
  await database.close();
});

const said = (words: string, voice: Voice) => ({
  line,
  body: TaskNoteBody.of(words),
  at: NOW,
  voice,
});

const asking = async (agent = JUNO, now = NOW): Promise<Task> => {
  const task = Task.add({
    line,
    at: present(line.stationKeyed(StationKey.of('implementation'))).id,
    title: TaskTitle.of('Fix the login'),
    rank: TaskRank.of('i'),
    startedByAgent: AgentStart.onItsOwn(agent),
    now,
    newId: () => randomUUID(),
  }).askedAbout(said('Which table?', Voice.station()), null);

  await tasks.add(task);

  return present(await tasks.find(task.id));
};

const asMember = () => ({
  person: member,
  team: TeamStanding.of({
    seesTeam: true,
    actsOnTeam: true,
    memberOfTeam: true,
  }),
  actors: everybodyActs,
});

const inboxHas = async (task: Task): Promise<boolean> => {
  const teams = new Set([line.teamId.value]);
  const scope: InboxScope = {
    workspaceId: line.workspaceId.value,
    viewer: member,
    teamsSeen: teams,
    teamsActedOn: teams,
    teamsJoined: new Map([...teams].map((each) => [each, new Date(0)])),
    isAdmin: false,
    teamActors: new Map([[line.teamId.value, TeamActors.of([member])]]),
  };

  return (await reader.open(scope)).some(
    (entry) => entry.kind === 'task' && entry.taskId === task.id.value,
  );
};

describe('a question that an agent gets first', () => {
  it('is loaded with its agent, and stays out of the inbox', async () => {
    const task = await asking();

    expect(task.openedFrom.agent).toEqual(JUNO);
    expect(task.follower).toEqual(JUNO);
    expect(task.firstResponder?.until).toEqual(
      new Date(+NOW + FIRST_RESPONSE_MS),
    );
    expect(await inboxHas(task)).toBe(false);
  });

  it('reaches the inbox once its agent leaves it', async () => {
    const task = await asking();

    await tasks.save(task.leftToPeople(null, NOW, 'said-nothing'));

    expect(await inboxHas(task)).toBe(true);
    expect(present(await tasks.find(task.id)).firstResponder).toBeNull();
  });

  it('never reaches the inbox when its agent answers, and keeps who answered', async () => {
    const task = await asking();

    await tasks.save(
      task.answeredByAgent(said('The users table.', Voice.agent(JUNO))),
    );

    const saved = present(await tasks.find(task.id));

    expect(await inboxHas(task)).toBe(false);
    expect(saved.waitsOnAQuestion).toBe(false);
    expect(present(saved.notes[1]).voice.agent).toEqual(JUNO);
  });

  it('reaches the inbox at once when a person stopped the run, and takes no answer of its agent', async () => {
    const working = Task.add({
      line,
      at: present(line.stationKeyed(StationKey.of('implementation'))).id,
      title: TaskTitle.of('Fix the login'),
      rank: TaskRank.of('i'),
      startedByAgent: AgentStart.onItsOwn(JUNO),
      now: NOW,
      newId: () => randomUUID(),
    });

    await tasks.add(
      working.askedAbout(
        { ...said('Stopped.', Voice.station()), stopped: true },
        null,
      ),
    );

    const saved = present(await tasks.find(working.id));

    expect(await inboxHas(saved)).toBe(true);
    expect(saved.pendingAsk?.stoppedAfter?.value).toBe(0);
    expect(() =>
      saved.answeredByAgent(said('The users table.', Voice.agent(JUNO))),
    ).toThrow(/A person stopped its run/);
  });

  it('reaches the inbox when a person stops the run that waits with it, until a person tags the agent', async () => {
    const task = await asking();
    const answer = said('The users table.', Voice.agent(JUNO));

    await tasks.save(task.runStoppedByAPerson(NOW));

    const stopped = present(await tasks.find(task.id));

    expect(await inboxHas(task)).toBe(true);
    expect(stopped.firstResponder).toBeNull();
    expect(() => stopped.answeredByAgent(answer)).toThrow(
      /A person stopped its run/,
    );

    await tasks.save(
      stopped.tagAgents(
        [JUNO],
        said('@Juno go on.', Voice.person(member)),
        asMember(),
        TeamMembers.of([member]),
      ),
    );
    await tasks.save(
      present(await tasks.find(task.id)).answeredByAgent(answer),
    );

    expect(present(await tasks.find(task.id)).waitsOnAQuestion).toBe(false);
  });

  it('counts the tasks its agent started on its own, until a person writes on one', async () => {
    const own = new DrizzleAgentTasksReader(database.db);
    const scout = SpeakingAgent.of({ id: randomUUID(), name: 'Scout' });
    const older = await asking(scout);
    await asking(scout, new Date(+NOW + 1000));

    expect(await own.ownOf(scout.id, 10)).toEqual({
      open: 2,
      untouchedInARow: 2,
    });

    await database.db.insert(schema.taskNote).values({
      taskId: older.id.value,
      position: 99,
      stationId: present(line.stations[0]).id.value,
      kind: 'message',
      body: 'I look at it.',
      voice: 'person',
      authorId: member.value,
      at: NOW,
    });

    expect(await own.ownOf(scout.id, 10)).toEqual({
      open: 2,
      untouchedInARow: 1,
    });
  });

  it('keeps whom a person tagged, and keeps it from the line', async () => {
    const task = await asking();
    const milo = SpeakingAgent.of({ id: randomUUID(), name: 'Milo' });

    await tasks.save(
      task.tagAgents(
        [milo],
        said('@Milo what would you do?', Voice.person(member)),
        asMember(),
        TeamMembers.of([member]),
      ),
    );

    const tagged = present(await tasks.find(task.id));

    expect(tagged.notes[1]).toMatchObject({
      form: 'agent-talk',
      tagged: [milo],
    });
    expect(tagged.unacknowledged).toEqual([]);
  });

  it('keeps that a person corrected the answer, and tells the line', async () => {
    const task = (await asking()).answeredByAgent(
      said('The users table.', Voice.agent(JUNO)),
    );

    await tasks.save(
      task.corrected(
        said('No, accounts.', Voice.person(member)),
        asMember(),
        TeamMembers.of([member]),
      ),
    );

    const saved = present(await tasks.find(task.id));
    const correction = present(saved.notes[2]);

    expect(correction.form).toBe('correction');
    expect(saved.tells(correction, line).value).toBe(
      'A person corrected the answer of Juno. Where the two differ, follow the person.\n\nNo, accounts.',
    );
  });

  it('reaches the inbox at once when agents gave the last three answers', async () => {
    const task = await asking();
    const by = said('The users table.', Voice.agent(JUNO));

    for (const last of [false, false, true]) {
      await tasks.save(present(await tasks.find(task.id)).answeredByAgent(by));
      await tasks.save(
        present(await tasks.find(task.id)).askedAbout(
          said('Which column?', Voice.station()),
          null,
        ),
      );

      expect(await inboxHas(task)).toBe(last);
    }

    const saved = present(await tasks.find(task.id));

    expect(saved.firstResponder).toBeNull();
    expect(() => saved.answeredByAgent(by)).toThrow(/last 3 answers/);
  });

  it('reaches the inbox at once after a person corrected an agent', async () => {
    const task = await asking();

    await tasks.save(
      task.answeredByAgent(said('The users table.', Voice.agent(JUNO))),
    );
    await tasks.save(
      present(await tasks.find(task.id)).corrected(
        said('No, accounts.', Voice.person(member)),
        asMember(),
        TeamMembers.of([member]),
      ),
    );
    await tasks.save(
      present(await tasks.find(task.id)).askedAbout(
        said('Which column?', Voice.station()),
        null,
      ),
    );

    expect(await inboxHas(task)).toBe(true);
    expect(present(await tasks.find(task.id)).answerDenied(JUNO.id, NOW)).toBe(
      'corrected',
    );
  });

  it.each([
    [
      'failure',
      { form: 'failure' as const, failure: TaskFailure.fromRun('exited') },
      'failed-again',
      '**The station failed again.**',
    ],
    [
      'problem',
      { raisedFor: 'failing-checks' as const },
      'raised-again',
      '**The checks failed again.**',
    ],
  ])(
    'reaches the inbox at once when the same %s comes again',
    async (_what, trouble, why, sentence) => {
      const troubled = {
        ...said('It went wrong.', Voice.station()),
        ...trouble,
      };
      const task = Task.add({
        line,
        at: present(line.stationKeyed(StationKey.of('implementation'))).id,
        title: TaskTitle.of('Fix the login'),
        rank: TaskRank.of('i'),
        startedByAgent: AgentStart.onItsOwn(JUNO),
        now: NOW,
        newId: () => randomUUID(),
      }).askedAbout(troubled, null);

      await tasks.add(task);
      expect(await inboxHas(task)).toBe(false);

      await tasks.save(
        present(await tasks.find(task.id)).answeredByAgent(
          said('Try again.', Voice.agent(JUNO)),
        ),
      );
      await tasks.save(
        present(await tasks.find(task.id)).askedAbout(troubled, null),
      );

      const saved = present(await tasks.find(task.id));

      expect(await inboxHas(task)).toBe(true);
      expect(saved.answerDenied(JUNO.id, NOW)).toBe(why);
      expect(present(saved.pendingAsk).notice).toBe(sentence);
    },
  );

  it('can still be answered by a tagged agent that took it over, and not by the one that was too late', async () => {
    const task = await asking();
    const late = new Date(+NOW + FIRST_RESPONSE_MS);
    const changes = async (change: (stored: Task) => Task) =>
      tasks.save(change(present(await tasks.find(task.id))));
    const words = said('Go on.', Voice.person(member));
    const tagging = (agent: SpeakingAgent) => (stored: Task) =>
      stored.tagAgents([agent], words, asMember(), TeamMembers.of([member]));

    await changes(tagging(JUNO));
    await changes(tagging(MILO));
    await changes((stored) =>
      stored.answerAs(asMember(), present(stored.openConversation).from, words),
    );
    await changes((stored) =>
      stored.askedAbout(said('Which column?', Voice.station()), null),
    );
    await changes((stored) =>
      stored.takenOver({ ...said('Mine.', Voice.agent(MILO)), at: late }),
    );

    const saved = present(await tasks.find(task.id));

    expect(await inboxHas(task)).toBe(true);
    expect(saved.follower?.id).toEqual(MILO.id);
    expect(saved.answerDenied(MILO.id, late)).toBeNull();
    expect(saved.answerDenied(JUNO.id, late)).toBe('with-people');
  });

  it('keeps which agent had a question first that people had before', async () => {
    const people = Task.add({
      line,
      at: present(line.stationKeyed(StationKey.of('implementation'))).id,
      title: TaskTitle.of('Fix the logout'),
      rank: TaskRank.of('j'),
      now: NOW,
      newId: () => randomUUID(),
    }).askedAbout(said('Which table?', Voice.station()), null);

    await tasks.add(people);

    const stored = async () => present(await tasks.find(people.id));

    await tasks.save(
      (await stored()).tagAgents(
        [MILO],
        said('Take it.', Voice.person(member)),
        asMember(),
        TeamMembers.of([member]),
      ),
    );
    await tasks.save(
      (await stored()).takenOver(said('Mine.', Voice.agent(MILO))),
    );

    expect((await stored()).firstResponder?.is(MILO.id)).toBe(true);
    expect((await stored()).pendingAsk?.askedFirst).toMatchObject({
      agent: MILO.id,
      until: new Date(+NOW + FIRST_RESPONSE_MS),
    });

    const early = new Date(+NOW + 60_000);

    await tasks.save(
      (await stored()).leftToPeople(null, early, 'said-nothing'),
    );

    expect((await stored()).pendingAsk?.askedFirst?.until).toEqual(early);
  });

  it('is found when its agent is overdue, and not before', async () => {
    const task = await asking();
    const due = +NOW + FIRST_RESPONSE_MS;
    const overdueAt = async (at: number) =>
      (await tasks.withAgentAnswerDueBefore(new Date(at), 100)).some((each) =>
        each.id.equals(task.id),
      );

    expect(await overdueAt(due - 1)).toBe(false);
    expect(await overdueAt(due)).toBe(true);
  });
});

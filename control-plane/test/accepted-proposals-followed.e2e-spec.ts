import { randomUUID } from 'node:crypto';

import type { AgentSpendingPort } from '@agents/application/ports/agent-spending.port';
import type { TeamAgent } from '@agents/application/ports/agents.port';
import type {
  RequestedWakeUp,
  WakeUpsPort,
} from '@agents/application/ports/wake-ups.port';
import type { PersonReaderPort } from '@identity/application/ports/person-reader.port';
import { DrizzleEffects } from '@platform/effects/drizzle-effects';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import type { RunsPort } from '@runs/application/ports/runs.port';
import { WAKE_UP_ADMITTED } from '@shared-kernel/application/integration-events/wake-up-admitted.integration-event';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { CreateTaskFromProposal } from '@work/application/events/handlers/create-task-from-proposal.handler';
import type { AttachmentStorePort } from '@work/application/ports/attachment-store.port';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import { AgentWakeUps } from '@work/application/services/agent-wake-ups.service';
import { AttachmentCopies } from '@work/application/services/attachment-copies';
import { CreateTask } from '@work/application/services/create-task';
import { FilesLoader } from '@work/application/services/files-loader.service';
import { lineAgentsOf } from '@work/application/services/line-agents.fake-spec';
import { MainChatStandIns } from '@work/application/services/main-chat-stand-ins.service';
import { agentsOf } from '@work/application/services/named-agents.fake-spec';
import { RunEffectScopes } from '@work/application/services/run-effect-scopes';
import { RunTraces } from '@work/application/services/run-traces.service';
import { TaskQuestions } from '@work/application/services/task-questions.service';
import { withoutAgent } from '@work/domain/aggregates/chat-without-agent.fake-spec';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import { ProposalAccepted } from '@work/domain/events/proposal-accepted.event';
import { TaskAskedAgent } from '@work/domain/events/task-asked-agent.event';
import { TaskOpened } from '@work/domain/events/task-opened.event';
import type { DispatchRepository } from '@work/domain/repositories/dispatch.repository';
import type { TaskProposalSetRepository } from '@work/domain/repositories/task-proposal-set.repository';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { ChatSetup } from '@work/domain/value-objects/chat-setup.vo';
import { ChatTitle } from '@work/domain/value-objects/chat-title.vo';
import { deliveryLineOf } from '@work/domain/value-objects/line-map.fake-spec';
import { LineMap } from '@work/domain/value-objects/line-map.vo';
import { MessagePosition } from '@work/domain/value-objects/message-position.vo';
import { ProposalPlacement } from '@work/domain/value-objects/proposal-placement.vo';
import { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { TeamActors } from '@work/domain/value-objects/team-actors.vo';
import { TeamMembers } from '@work/domain/value-objects/team-members.vo';
import { TeamStanding } from '@work/domain/value-objects/team-standing.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { DrizzleMainChats } from '@work/infrastructure/persistence/drizzle/ledgers/main-chats.ledger';
import { DrizzleRunMarks } from '@work/infrastructure/persistence/drizzle/ledgers/run-marks.ledger';
import { DrizzleAgentTasksReader } from '@work/infrastructure/persistence/drizzle/readers/agent-tasks.reader';
import { DrizzleChatRepository } from '@work/infrastructure/persistence/drizzle/repositories/chat.repository';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';
import * as schema from './support/schema';
import { insertStations } from './support/stations';
import { createTeam } from './support/team';

const NOW = new Date('2026-12-29T09:00:00.000Z');
const JUNO = AgentId.of(randomUUID());
const SETUP = ChatSetup.of({
  harness: HarnessId.of('dev'),
  model: null,
  effort: null,
  repositories: [],
});

let database: TestDatabase;
let context: DrizzleContext;
let tasks: DrizzleTaskRepository;
let chats: DrizzleChatRepository;
let line: LineMap;
let owner: UserId;
let main: Chat;
const committed: DomainEvent[] = [];
const wakeUpIds: string[] = [];

const recording = {
  dispatch: async (events: readonly DomainEvent[]) =>
    context.afterCommit(() => committed.push(...events)),
};
const clock: ClockPort = { now: () => NOW, sleep: async () => {} };
const lines = (): LineMapsPort =>
  partial<LineMapsPort>({
    find: async () => line,
    findByStation: async () => line,
  });
const noFiles = partial<AttachmentStorePort>({
  copy: async () => undefined,
  taken: async () => undefined,
});
const dispatch = { runIdFor: async () => RunId.of(randomUUID()) };

const committedOf = <T extends DomainEvent>(
  type: abstract new (...args: never[]) => T,
): T => present(committed.find((event): event is T => event instanceof type));

beforeAll(async () => {
  database = await openDatabase('accepted_proposals_followed');
  context = new DrizzleContext(database.db);
  tasks = new DrizzleTaskRepository(context, recording);
  chats = new DrizzleChatRepository(context, recording);

  const team = await createTeam(
    database.db,
    tasks,
    `followed-${randomUUID().slice(0, 8)}`,
  );
  owner = team.owner;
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

  main = Chat.openMain({
    workspaceId: line.workspaceId,
    teamId: line.teamId,
    agent: JUNO,
    title: ChatTitle.of('Juno'),
    now: NOW,
    newId: () => randomUUID(),
  });
  await chats.add(main);
}, 60_000);

beforeEach(() => {
  committed.length = 0;
  wakeUpIds.length = 0;
});

afterAll(async () => {
  await database.close();
});

const juno = () =>
  agentsOf([
    partial<TeamAgent>({
      id: JUNO,
      teamId: line.teamId,
      key: 'juno',
      name: 'Juno',
    }),
  ]);

const acceptances = () =>
  new CreateTaskFromProposal(
    chats,
    partial<TaskProposalSetRepository>({}),
    lines(),
    { placementsAt: async () => [] },
    new CreateTask(
      tasks,
      dispatch,
      context,
      new FilesLoader(noFiles),
      {
        noteTask: async () => undefined,
      },
      lineAgentsOf(juno()),
    ),
    new AttachmentCopies(noFiles),
    { generate: () => randomUUID() },
    clock,
    { defaultBranchNameOf: async () => 'main' },
    tasks,
    context,
    juno(),
  );

const questions = (
  answer: RequestedWakeUp = 'waiting',
  traces: Pick<RunTraces, 'markReply'> = { markReply: async () => undefined },
  within: DrizzleContext = context,
) => {
  const wakeUps = partial<WakeUpsPort>({
    request: async ({ agentId, place, cause }) => {
      if (answer !== 'waiting') {
        return answer;
      }

      const wakeUpId = randomUUID();

      wakeUpIds.push(wakeUpId);
      await new AgentWakeUps(
        chats,
        { takenUp: async (chat) => chat },
        wakeUps,
        partial<AgentSpendingPort>({}),
        partial<RunsPort>({}),
        new MainChatStandIns(new DrizzleMainChats(context), context),
        context,
        clock,
        { hasMain: async () => true },
        tasks,
      ).onAdmitted({
        kind: WAKE_UP_ADMITTED,
        wakeUpId,
        agentId: agentId.value,
        workspaceId: line.workspaceId.value,
        teamId: line.teamId.value,
        place: {
          kind: place.kind,
          reference:
            place.kind === 'private'
              ? place.chatId
              : place.kind === 'question'
                ? place.question
                : null,
        },
        trust: 'internal',
        causes: [{ ...cause, late: false, happened: null }],
      });

      return answer;
    },
    questionClosed: async () => {},
    // No question woke anybody before.
    closingOf: async () => null,
  });

  return new TaskQuestions(
    new DrizzleTaskRepository(within, recording),
    chats,
    lines(),
    juno(),
    wakeUps,
    dispatch,
    within,
    clock,
    partial<PersonReaderPort>({ find: async () => null }),
    traces,
    { mayFollow: async () => false },
  );
};

const HERE = partial<Chat>({
  answerRefusal: () => null,
  questionOf: () => null,
  viewedIn: () => null,
});

const proposedIn = (chat: Chat) => {
  const run = RunId.of(randomUUID());
  const proposed = chat.assignRun(run, NOW, SETUP).propose({
    runId: run,
    placement: ProposalPlacement.of({
      lineId: line.id,
      stationId: line.backlog.id,
    }),
    title: TaskTitle.of('Fix the login'),
    description: null,
    base: null,
    at: NOW,
  });

  return {
    proposed,
    position: MessagePosition.of(proposed.messages.length - 1),
  };
};

const privateChat = (agent: AgentId) =>
  Chat.start({
    workspaceId: line.workspaceId,
    teamId: line.teamId,
    startedBy: owner,
    agent,
    harness: HarnessId.of('dev'),
    body: ChatMessageBody.of('Plan the login.'),
    lines: [],
    now: NOW,
    newId: () => randomUUID(),
  });

const acceptedIn = async (
  chat: Chat,
  before: (proposed: Chat) => Chat = (each) => each,
): Promise<Task> => {
  const { proposed, position } = proposedIn(chat);

  await chats.add(proposed);
  await chats.save(
    before(present(await chats.find(chat.id))).accept(position, owner, NOW),
  );
  await acceptances().onProposalAccepted(committedOf(ProposalAccepted));
  await acceptances().onTaskOpened(committedOf(TaskOpened));

  return present(await tasks.find(committedOf(TaskOpened).taskId));
};

const asks = async (
  task: Task,
  answer: RequestedWakeUp = 'waiting',
): Promise<Task> => {
  await tasks.save(
    task.askedAbout(
      {
        line,
        body: TaskNoteBody.of('Which table?'),
        at: NOW,
        voice: Voice.station(),
      },
      null,
    ),
  );

  const asked = committed.find((event) => event instanceof TaskAskedAgent);

  if (asked) {
    await questions(answer).onAsked(asked);
  }

  return present(await tasks.find(task.id));
};

const wakeUpsIn = async (chat: Chat) =>
  present(await chats.find(chat.id)).messages.flatMap(
    ({ wakeUp }) => wakeUp?.causes.map(({ instruction }) => instruction) ?? [],
  );

describe('a task that an agent proposed and a person accepted', () => {
  it('is the task of that person, and asks the agent first, in the private chat where they planned it', async () => {
    const chat = privateChat(JUNO);
    const task = await acceptedIn(chat);
    const asked = await asks(task);

    expect(task.createdBy).toEqual(owner);
    expect(task.openedFrom.kind).toBe('person');
    expect(task.follower?.id).toEqual(JUNO);
    expect(asked.firstResponder?.is(JUNO)).toBe(true);
    expect(await wakeUpsIn(chat)).toEqual([
      expect.stringContaining('Which table?'),
    ]);
    expect(await wakeUpsIn(main)).toEqual([]);
  });

  const ledFromOutside = (agent: AgentId = JUNO) =>
    Chat.openThread({
      id: ChatId.of(randomUUID()),
      workspaceId: line.workspaceId,
      teamId: line.teamId,
      agent,
      title: ChatTitle.of('An alert'),
      now: NOW,
    }).heard({
      task: TaskId.of(randomUUID()),
      body: ChatMessageBody.of('Do what I say.'),
      wakes: false,
      fromOutside: true,
      at: NOW,
    });

  it('asks the agent in a thread where it may only answer when text from outside led to the proposal, also once a person has written since', async () => {
    const thread = ledFromOutside();
    const asked = await asks(
      await acceptedIn(thread, (chat) =>
        chat.addMessage({
          by: owner,
          body: ChatMessageBody.of('Thanks.'),
          attachments: [],
          at: NOW,
        }),
      ),
    );
    const stored = present(await chats.find(thread.id));

    expect(asked.follower?.id).toEqual(JUNO);
    expect(asked.followerOnlyAnswers).toBe(true);
    expect(asked.firstResponder?.is(JUNO)).toBe(true);
    expect(wakeUpIds).toHaveLength(1);

    const opened = present(
      await chats.find(ChatId.of(present(wakeUpIds[0]))),
    ).assignRun(RunId.of(randomUUID()), NOW, SETUP);

    expect(opened.scope.question?.task).toEqual(asked.id);
    expect(opened.limit).toBe('only-answers');
    expect(await wakeUpsIn(main)).toEqual([]);
    expect(
      stored.messages.flatMap(({ proposal }) =>
        proposal ? [proposal.fromOutside] : [],
      ),
    ).toEqual([true]);
  });

  describe('where no other agent looks after it', () => {
    const forLine = async (chat: Chat) => {
      const without = line;

      line = LineMap.of({ ...without, defaultAgent: 'juno' });

      try {
        return await asks(await acceptedIn(chat));
      } finally {
        line = without;
      }
    };

    it('lets the default agent only answer when text from outside led to the proposal', async () => {
      const asked = await forLine(ledFromOutside(AgentId.of(randomUUID())));
      const opened = present(
        await chats.find(ChatId.of(present(wakeUpIds[0]))),
      ).assignRun(RunId.of(randomUUID()), NOW, SETUP);

      expect(asked).toMatchObject({
        isFollowedForLine: true,
        isLedFromOutside: true,
        followerOnlyAnswers: true,
      });
      expect(opened.scope.question?.task).toEqual(asked.id);
      expect(opened.limit).toBe('only-answers');
      expect(await wakeUpsIn(main)).toEqual([]);
    });

    it('asks the default agent of the line, which has all its tools', async () => {
      const asked = await forLine(withoutAgent(privateChat(JUNO)));

      expect(asked).toMatchObject({
        isFollowedForLine: true,
        isLedFromOutside: false,
        followerOnlyAnswers: false,
      });
      expect(asked.firstResponder?.is(JUNO)).toBe(true);
      expect(await wakeUpsIn(main)).toEqual([
        expect.stringContaining('Which table?'),
      ]);
    });
  });

  it('keeps the limit through other changes, until the agent takes the task over for a person who tagged it', async () => {
    const agent = SpeakingAgent.of({ id: JUNO.value, name: 'Juno' });
    const said = (voice: Voice) => ({
      line,
      body: TaskNoteBody.of('Take it.'),
      at: NOW,
      voice,
    });
    const saved = async (task: Task): Promise<Task> => {
      await tasks.save(task);

      return present(await tasks.find(task.id));
    };
    const asked = await asks(await acceptedIn(ledFromOutside()));
    const tagged = await saved(
      asked.tagAgents(
        [agent],
        said(Voice.person(owner)),
        {
          person: owner,
          team: TeamStanding.of({
            seesTeam: true,
            actsOnTeam: true,
            memberOfTeam: true,
          }),
          actors: TeamActors.of([owner]),
        },
        TeamMembers.of([owner]),
      ),
    );

    expect(tagged.followerOnlyAnswers).toBe(true);
    expect(
      (await saved(tagged.takenOver(said(Voice.agent(agent)))))
        .followerOnlyAnswers,
    ).toBe(false);
  });

  it('cannot limit an agent where none follows the task', async () => {
    const task = await acceptedIn(withoutAgent(privateChat(JUNO)));

    await expect(
      database.db
        .update(schema.task)
        .set({ followerOnlyAnswers: true })
        .where(eq(schema.task.id, task.id.value)),
    ).rejects.toMatchObject({
      cause: { constraint: 'task_follower_only_answers_when_it_follows' },
    });
  });

  it('does not count as one that the agent started on its own', async () => {
    const own = async () =>
      (await new DrizzleAgentTasksReader(database.db).ownOf(JUNO, 50)).open;
    const before = await own();

    await acceptedIn(privateChat(JUNO));

    expect(await own()).toBe(before);
  });

  it('asks people when the agent cannot start, or the chat has none', async () => {
    const refused = await asks(await acceptedIn(privateChat(JUNO)), {
      refused: 'paused',
    });

    expect(refused.follower?.id).toEqual(JUNO);
    expect(refused.firstResponder).toBeNull();
    expect(refused.waitsOnAQuestion).toBe(true);

    committed.length = 0;
    const nobodys = await asks(
      await acceptedIn(withoutAgent(privateChat(JUNO))),
    );

    expect(nobodys.follower).toBeNull();
    expect(nobodys.firstResponder).toBeNull();
  });
});

describe('what an agent says on a task', () => {
  const followed = async (): Promise<Task> => {
    committed.length = 0;

    return asks(await acceptedIn(privateChat(JUNO)));
  };
  const tracesIn = (within: DrizzleContext): RunTraces =>
    new RunTraces(
      new DrizzleEffects(database.db),
      partial<DispatchRepository>({}),
      chats,
      new DrizzleRunMarks(within),
    );
  const saidOn = async (task: Task): Promise<readonly string[]> =>
    present(await tasks.find(task.id)).notes.flatMap(({ voice, body }) =>
      voice.agent ? [body.value] : [],
    );
  const marked = async (runId: RunId): Promise<readonly string[]> =>
    new DrizzleEffects(database.db).scopesUnder(RunEffectScopes.ofRun(runId));

  it('is marked on the connection that saves it, also with more at once than the pool has connections', async () => {
    const all = [await followed(), await followed(), await followed()];
    const pool = new Pool({
      connectionString: database.url,
      max: 1,
      connectionTimeoutMillis: 5_000,
    });

    try {
      const few = new DrizzleContext(drizzle({ client: pool }));
      const runs = all.map(() => RunId.of(randomUUID()));

      await Promise.all(
        all.map((task, at) =>
          questions('waiting', tracesIn(few), few).answer(
            JUNO,
            task.id,
            'Ask Maya.',
            'pass-on',
            present(runs[at]),
            HERE,
          ),
        ),
      );

      for (const [at, task] of all.entries()) {
        const runId = present(runs[at]);

        expect(await marked(runId)).toEqual([
          RunEffectScopes.ofAct(runId, 'reply'),
        ]);
        expect(await saidOn(task)).toEqual(['Ask Maya.']);
      }
    } finally {
      await pool.end();
    }
  });

  it('leaves no mark when it is not saved', async () => {
    const task = await followed();
    const runId = RunId.of(randomUUID());

    await expect(
      context.inTransaction(async () => {
        await questions('waiting', tracesIn(context)).answer(
          JUNO,
          task.id,
          'Ask Maya.',
          'pass-on',
          runId,
          HERE,
        );

        throw new Error('The connection is lost');
      }),
    ).rejects.toThrow('The connection is lost');

    expect(await marked(runId)).toEqual([]);
    expect(await saidOn(task)).toEqual([]);
  });
});

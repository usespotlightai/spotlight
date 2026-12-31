import { randomUUID } from 'node:crypto';

import type { AgentSpendingPort } from '@agents/application/ports/agent-spending.port';
import type { WakeUpsPort } from '@agents/application/ports/wake-ups.port';
import type { PersonReaderPort } from '@identity/application/ports/person-reader.port';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import type { RunsPort } from '@runs/application/ports/runs.port';
import { WAKE_UP_ADMITTED } from '@shared-kernel/application/integration-events/wake-up-admitted.integration-event';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { InputSchema } from '@shared-kernel/domain/value-objects/input-schema.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { SearchWords } from '@shared-kernel/domain/value-objects/search-words.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { AgentChats } from '@work/application/services/agent-chats.service';
import { AgentWakeUps } from '@work/application/services/agent-wake-ups.service';
import { tasksFollowedBy } from '@work/application/services/followed-tasks.fake-spec';
import { MainChatStandIns } from '@work/application/services/main-chat-stand-ins.service';
import { withoutAgent } from '@work/domain/aggregates/chat-without-agent.fake-spec';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import { Notice } from '@work/domain/aggregates/notice.aggregate';
import { AgentQuestion } from '@work/domain/value-objects/agent-question';
import { ApprovalNeeded } from '@work/domain/value-objects/approval-needed.vo';
import { ApprovalSubject } from '@work/domain/value-objects/approval-subject.vo';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { ChatSetup } from '@work/domain/value-objects/chat-setup.vo';
import { ChatTitle } from '@work/domain/value-objects/chat-title.vo';
import { ChatWakeUp } from '@work/domain/value-objects/chat-wake-up.vo';
import { HarnessSession } from '@work/domain/value-objects/harness-session.vo';
import { MessagePosition } from '@work/domain/value-objects/message-position.vo';
import { NotePosition } from '@work/domain/value-objects/note-position.vo';
import { NoticeId } from '@work/domain/value-objects/notice-id.vo';
import { NoticeLink } from '@work/domain/value-objects/notice-link.vo';
import { NoticeSubject } from '@work/domain/value-objects/notice-subject.vo';
import { NoticeWording } from '@work/domain/value-objects/notice-wording.vo';
import { ProposalPlacement } from '@work/domain/value-objects/proposal-placement.vo';
import { SessionSize } from '@work/domain/value-objects/session-size.vo';
import { SkippedLook } from '@work/domain/value-objects/skipped-look.vo';
import { TaskEnding } from '@work/domain/value-objects/task-ending.vo';
import { TaskQuestion } from '@work/domain/value-objects/task-question.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { TeamActors } from '@work/domain/value-objects/team-actors.vo';
import { ToolCall } from '@work/domain/value-objects/tool-call.vo';
import { ToolInputs } from '@work/domain/value-objects/tool-inputs.vo';
import { DrizzleChatReadings } from '@work/infrastructure/persistence/drizzle/ledgers/chat-readings.ledger';
import { DrizzleChatReplies } from '@work/infrastructure/persistence/drizzle/ledgers/chat-replies.ledger';
import { DrizzleMainChats } from '@work/infrastructure/persistence/drizzle/ledgers/main-chats.ledger';
import { DrizzleAgentPresenceReader } from '@work/infrastructure/persistence/drizzle/readers/agent-presence.reader';
import { DrizzleChatReader } from '@work/infrastructure/persistence/drizzle/readers/chat.reader';
import { DrizzleInboxReader } from '@work/infrastructure/persistence/drizzle/readers/inbox.reader';
import { DrizzleChatRepository } from '@work/infrastructure/persistence/drizzle/repositories/chat.repository';
import { DrizzleNoticeRepository } from '@work/infrastructure/persistence/drizzle/repositories/notice.repository';
import { notice } from '@work/infrastructure/persistence/drizzle/schemas/notice.schema';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';
import { eventually } from './support/eventually';
import { runReadModelIn } from './support/run-facts';
import * as schema from './support/schema';

const SETUP = ChatSetup.of({
  harness: HarnessId.of('claude-code'),
  model: null,
  effort: null,
  repositories: [],
});

let database: TestDatabase;
let context: DrizzleContext;
let chats: DrizzleChatRepository;
let reader: DrizzleChatReader;
let inbox: DrizzleInboxReader;
let readings: DrizzleChatReadings;

const TEAM = TeamId.of(randomUUID());
const WORKSPACE = WorkspaceId.of(randomUUID());
const ADA = UserId.of('user_ada');
const BEA = UserId.of('user_bea');
const NOW = new Date('2026-12-27T09:00:00.000Z');
const LATER = new Date('2026-12-27T09:05:00.000Z');
const LAST = new Date('2026-12-27T09:10:00.000Z');

const PEOPLE = partial<PersonReaderPort>({
  findMany: async (ids) =>
    new Map(
      ids.map((id) => [
        id.value,
        { id, name: `Name of ${id.value}`, image: null },
      ]),
    ),
});

beforeAll(async () => {
  database = await openDatabase('agent_chats');
  context = new DrizzleContext(database.db);
  const progress = runReadModelIn(context);
  chats = new DrizzleChatRepository(context, { dispatch: async () => {} });
  reader = new DrizzleChatReader(database.db, PEOPLE, progress);
  inbox = new DrizzleInboxReader(database.db, PEOPLE, progress);
  readings = new DrizzleChatReadings(context);
}, 60_000);

afterAll(async () => {
  await database.close();
});

const main = (agent = AgentId.of(randomUUID())) =>
  Chat.openMain({
    workspaceId: WORKSPACE,
    teamId: TEAM,
    agent,
    title: ChatTitle.of('Juno'),
    now: NOW,
    newId: () => randomUUID(),
  });

const working = (chat: Chat, run = RunId.of(randomUUID())) =>
  chat.assignRun(
    run,
    NOW,
    ChatSetup.of({
      harness: HarnessId.of('claude-code'),
      model: null,
      effort: null,
      repositories: [],
    }),
  );

const answered = (chat: Chat, at = LATER) =>
  chat.runEnded(present(chat.currentRunId), {
    session: HarnessSession.of('session_1'),
    claimedBy: null,
    lastWordsAt: at,
    endedAt: at,
  }).chat;

const privateChat = (agent: AgentId, startedBy = ADA) =>
  Chat.start({
    workspaceId: WORKSPACE,
    teamId: TEAM,
    startedBy,
    agent,
    harness: HarnessId.of('claude-code'),
    body: ChatMessageBody.of('Hello'),
    lines: [],
    now: NOW,
    newId: () => randomUUID(),
  });

const unreadFor = async (chat: Chat, person: UserId) =>
  (await reader.read(TEAM, chat.id, person))?.unread;

const agentChats = () =>
  new AgentChats(
    chats,
    {
      takenUp: async (chat) => chat,
      renewedUnlessQuiet: async (chat) => chat,
    },
    { generate: () => randomUUID() },
    { now: () => NOW, sleep: async () => {} },
    { inTransaction: (work) => context.inTransaction(work) },
    { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
    {
      exists: async () => true,
      nameOf: async () => 'Juno',
      isPaused: async () => false,
    },
    PEOPLE,
    partial<WakeUpsPort>({}),
  );

describe('the chats of an agent', () => {
  it('shows only what a person wrote, not what the agent reads with it', async () => {
    const agent = AgentId.of(randomUUID());
    const said = '@Milo and @Juno: which file first?';
    const thread = Chat.startThread({
      workspaceId: WORKSPACE,
      teamId: TEAM,
      startedBy: ADA,
      agent,
      harness: HarnessId.of('claude-code'),
      body: ChatMessageBody.of(said).withNotice('Also tagged here: Milo.'),
      lines: [],
      now: NOW,
      newId: () => randomUUID(),
    });
    await chats.add(thread);

    const shown = await reader.read(TEAM, thread.id, ADA);
    const kept = await chats.find(thread.id);
    const replies = new DrizzleChatReplies(context);
    const search = (words: string) =>
      replies.search(
        [{ id: thread.id, until: null }],
        SearchWords.of(words),
        null,
        10,
      );

    expect(shown?.messages.map((each) => each.body)).toEqual([said]);
    expect(shown?.title).toBe(said);
    expect(kept?.messages[0]?.body.value).toBe(
      `${said}\n\nAlso tagged here: Milo.`,
    );
    expect(await search('tagged')).toEqual([]);
    expect(await search('which file')).toMatchObject([{ body: said }]);
  });

  it('keeps the approval an agent asks for, and shows what was decided', async () => {
    const chat = working(main());
    await chats.add(chat);

    const call = ToolCall.of(
      Tool.of('linear.comment'),
      ToolInputs.of({ issue: 'ENG-1' }),
      { issue: InputSchema.of({ type: 'string' }) },
    );
    const { chat: asking } = present(await chats.find(chat.id)).clearFor({
      subject: ApprovalSubject.toolCall(call),
      needed: ApprovalNeeded.of('linear.comment', 'It posts publicly.'),
      body: ChatMessageBody.of('I need your approval.'),
      intent: null,
      by: present(chat.currentRunId),
      at: NOW,
    });
    await chats.save(asking);
    expect(await unreadFor(chat, ADA)).toBe(true);

    const position = MessagePosition.of(1);
    const waiting = answered(present(await chats.find(chat.id)));
    await chats.save(
      waiting.decideApproval({
        position,
        decision: 'approved',
        by: BEA,
        reason: '',
        edits: { issue: 'ENG-2' },
        told: ChatMessageBody.of('Bea approved your call.'),
        at: LATER,
      }),
    );

    const seen = present(await reader.read(TEAM, chat.id, ADA));

    expect(seen.messages.map((each) => each.kind)).toEqual([
      'greeting',
      'approval',
    ]);
    expect(seen.messages[1]?.approval).toMatchObject({
      name: 'linear.comment',
      status: 'approved',
      inputs: [{ name: 'issue', value: 'ENG-1' }],
      edited: [{ name: 'issue', value: 'ENG-2' }],
      decidedBy: { id: BEA.value },
    });

    const next = working(present(await chats.find(chat.id)));

    expect(next.approverOf(Tool.of('linear.comment'))).toEqual(BEA);
  });

  it('saves and loads the main chat with nobody as its starter', async () => {
    const chat = main();
    await chats.add(chat);

    const found = present(await chats.find(chat.id));

    expect(found.startedBy).toBeNull();
    expect(found.harness).toBeNull();
    expect(found.scope.equals(chat.scope)).toBe(true);
    expect(found.wantsFollowUp).toBe(true);
  });

  it('keeps one main chat for each agent', async () => {
    const agent = AgentId.of(randomUUID());
    await chats.add(main(agent));

    await expect(chats.add(main(agent))).rejects.toThrow(
      /Failed query|duplicate/,
    );
  });

  it('is unread for each person until that person reads it', async () => {
    const chat = main();
    await chats.add(chat);

    expect(await unreadFor(chat, ADA)).toBe(false);

    await chats.save(answered(working(present(await chats.find(chat.id)))));

    expect(await unreadFor(chat, ADA)).toBe(true);

    await readings.record(chat.id, ADA, LAST);

    expect(await unreadFor(chat, ADA)).toBe(false);
    expect(await unreadFor(chat, BEA)).toBe(true);
  });

  it('is not unread for the person who wrote last, and names each writer', async () => {
    const chat = main();
    await chats.add(chat);
    await chats.save(
      present(await chats.find(chat.id)).addMessage({
        by: ADA,
        body: ChatMessageBody.of('One'),
        at: LATER,
      }),
    );

    expect(await unreadFor(chat, ADA)).toBe(false);
    expect(await unreadFor(chat, BEA)).toBe(true);
    expect(
      (await reader.read(TEAM, chat.id, BEA))?.messages.map(
        (each) => each.author?.name ?? null,
      ),
    ).toEqual([null, 'Name of user_ada']);
  });

  it('stays out of the inbox and of the list of private chats', async () => {
    await chats.add(answered(working(main())));

    const shown = await inbox.open({
      workspaceId: WORKSPACE.value,
      viewer: ADA,
      teamsSeen: new Set([TEAM.value]),
      teamsActedOn: new Set([TEAM.value]),
      teamsJoined: new Map([[TEAM.value, new Date(0)]]),
      isAdmin: true,
      teamActors: new Map([[TEAM.value, TeamActors.of([ADA])]]),
    });

    expect(shown.filter((each) => each.kind === 'chat')).toEqual([]);
  });

  it('lists the private chats with an agent, and those that name none for the oldest agent', async () => {
    const person = UserId.of(randomUUID());
    const agent = AgentId.of(randomUUID());
    const other = AgentId.of(randomUUID());
    const [mine, unnamed, others] = [
      privateChat(agent, person),
      withoutAgent(privateChat(agent, person)),
      privateChat(other, person),
    ];
    for (const each of [mine, unnamed, others]) {
      await chats.add(each);
    }
    const listed = async (unnamedToo: boolean) =>
      (
        await reader.startedBy(
          TEAM,
          person,
          { limit: 10, before: null },
          null,
          { agentId: agent, unnamedToo },
        )
      ).items
        .map((each) => each.id)
        .sort();

    expect(await listed(false)).toEqual([mine.id.value]);
    expect(await listed(true)).toEqual(
      [mine.id.value, unnamed.id.value].sort(),
    );
  });

  it('opens the main chat once, however often it hears of the agent', async () => {
    const agent = {
      id: AgentId.of(randomUUID()),
      workspaceId: WORKSPACE,
      teamId: TEAM,
      name: 'Juno',
    };

    await agentChats().follow(agent);
    await agentChats().follow(agent);

    expect(await chats.idsOfAgent(agent.id)).toHaveLength(1);
  });

  it('deletes every chat of an agent with it, private ones too', async () => {
    const agent = AgentId.of(randomUUID());
    const shared = main(agent);
    const own = privateChat(agent);
    await chats.add(shared);
    await chats.add(own);

    await agentChats().letGo(agent);

    expect(await chats.find(shared.id)).toBeNull();
    expect(await chats.find(own.id)).toBeNull();
  });

  it('keeps that text from outside led to a task that ended', async () => {
    const ending = (id: string, fromOutside: boolean) =>
      TaskEnding.of({
        task: TaskId.of(id),
        title: TaskTitle.of('Fix the login'),
        state: 'completed',
        pullRequests: [],
        fromOutside,
      });
    const chat = main()
      .heardEnding(ending('task_1', true), NOW)
      .heardEnding(ending('task_2', false), NOW);

    await chats.add(chat);

    expect(
      present(await chats.find(chat.id)).messages.flatMap(({ taskEnding }) =>
        taskEnding ? [taskEnding.fromOutside] : [],
      ),
    ).toEqual([true, false]);
  });

  it('leaves no thread behind that a person starts while the agent is deleted', async () => {
    const agent = AgentId.of(randomUUID());
    const thread = Chat.startThreadInTeam({
      workspaceId: WORKSPACE,
      teamId: TEAM,
      startedBy: ADA,
      agent,
      harness: HarnessId.of('claude-code'),
      body: ChatMessageBody.of('What is still open?'),
      lines: [],
      now: NOW,
      newId: () => randomUUID(),
    });
    const waitsForStart = async () => {
      const { rows } = await database.db.execute(
        sql`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`,
      );

      return rows.length > 0;
    };
    let begin = () => {};
    const locked = new Promise<void>((resolve) => {
      begin = resolve;
    });

    await chats.add(main(agent));

    // Begun out here, so that it is not part of the transaction.
    const deleted = locked.then(() => agentChats().letGo(agent));

    await context.inTransaction(async () => {
      await chats.mainOf(agent);
      await chats.add(thread);
      begin();
      await eventually(waitsForStart);
    });
    await deleted;

    expect(await chats.idsOfAgent(agent)).toEqual([]);
  });

  it('keeps that a thread may only answer, and lets no other chat search it', async () => {
    const agent = AgentId.of(randomUUID());
    const threadFor = async (
      onlyAnswers: boolean,
      taskFromOutside = onlyAnswers,
    ): Promise<Chat> => {
      const thread = Chat.openThread({
        id: ChatId.of(randomUUID()),
        workspaceId: WORKSPACE,
        teamId: TEAM,
        agent,
        question: TaskQuestion.of(TaskId.of(randomUUID()), NotePosition.of(1)),
        title: ChatTitle.of('Which file?'),
        now: NOW,
      }).woken(
        ChatWakeUp.of({
          reference: randomUUID(),
          trust: 'external',
          causes: [
            {
              kind: 'task-asked',
              subject: 'Which file?',
              instruction: null,
              late: false,
              happened: null,
            },
          ],
          onlyAnswers,
          taskFromOutside,
        }),
        NOW,
      );

      await chats.add(working(thread));

      return present(await chats.find(thread.id));
    };
    const limited = await threadFor(false);
    const answering = await threadFor(true);
    const limitedByBoth = await threadFor(false, true);

    expect(limited.limit).toBe('woken-from-outside');
    expect(answering.limit).toBe('only-answers');
    expect(limitedByBoth.limit).toBe('woken-from-outside');
    expect(await reader.questionThreadsOf(TEAM, agent)).toEqual([limited.id]);

    // However large it is, nobody goes on there, so it needs no summary.
    await chats.save(
      answered(answering).recordSessionSize(
        present(answering.currentRunId),
        SessionSize.of(180_000, 200_000),
      ),
    );
    expect(await chats.quietSince(LAST, 1_000, null)).not.toContainEqual(
      answering.id,
    );
  });

  it('saves and loads a wake-up, a renewal and the size of a session', async () => {
    const wakeUp = ChatWakeUp.of({
      reference: randomUUID(),
      trust: 'external',
      causes: [
        {
          kind: 'routine',
          subject: 'Checks',
          instruction: null,
          late: true,
          happened: {
            event: 'github.checks.failed',
            facts: { branch: 'main' },
          },
        },
      ],
    });
    const chat = answered(working(main()));
    await chats.add(chat);
    const awake = working(
      present(await chats.find(chat.id)).woken(wakeUp, NOW),
    );
    await chats.save(awake);
    const run = present(awake.currentRunId);
    const waking = present(await chats.find(chat.id));

    expect(waking.purpose).toBe('waking');
    expect(waking.currentWakeUp).toEqual(wakeUp);

    await chats.save(waking.staysQuiet(run, 'All is well.'));
    const quiet = present(await chats.find(chat.id));

    expect(quiet.wakeUpOf(run)?.quiet).toBe('All is well.');

    const summary = RunId.of(randomUUID());
    await chats.save(
      answered(quiet).recordSessionSize(run, SessionSize.of(180_000, 200_000)),
    );
    const large = present(await chats.find(chat.id));

    expect(large.sessionSize).toEqual(SessionSize.of(180_000, 200_000));
    expect(await chats.quietSince(LAST, 1_000, null)).toContainEqual(chat.id);
    expect(await chats.quietSince(NOW, 1_000, null)).not.toContainEqual(
      chat.id,
    );

    await chats.save(large.summarize(summary, 'size'));
    const summarizing = present(await chats.find(chat.id));

    expect(summarizing.renewingFor).toBe('size');

    await chats.save(
      summarizing.renewed({
        runId: summary,
        summary: 'So far',
        harness: HarnessId.of('claude-code'),
        notebookRevision: 2,
        at: LAST,
      }),
    );
    const renewed = present(await chats.find(chat.id));

    expect(renewed.session).toBeNull();
    expect(renewed.sessionSize).toBeNull();
    expect(renewed.lastRenewal).toMatchObject({
      reason: 'size',
      summary: 'So far',
      notebookRevision: 2,
    });
  });

  it('keeps and shows which completed tasks an agent did not look at, and does not mark them unread', async () => {
    const chat = answered(working(main()), NOW);
    await chats.add(chat);
    await readings.record(chat.id, ADA, NOW);
    const look = SkippedLook.of({
      reference: 'wake_1',
      because: 'at-ceiling',
      tasks: [
        {
          id: TaskId.of('task_1'),
          title: TaskTitle.of('Remove the old login'),
        },
      ],
    });

    await chats.save(
      present(await chats.find(chat.id)).skippedLook(look, LATER),
    );

    const kept = present(await chats.find(chat.id));
    const shown = await reader.read(TEAM, chat.id, ADA);

    expect(kept.messages.slice(-1)[0]?.skippedLook).toEqual(look);
    expect(shown?.messages.slice(-1)[0]).toMatchObject({
      kind: 'look-skipped',
      skippedLook: {
        because: 'at-ceiling',
        tasks: [{ id: 'task_1', title: 'Remove the old login' }],
      },
    });
    expect(shown?.unread).toBe(false);
  });

  it('shows neither a wake-up nor a renewal as unread', async () => {
    const chat = answered(working(main()), NOW);
    await chats.add(chat);
    await readings.record(chat.id, ADA, LATER);
    const woken = present(await chats.find(chat.id)).woken(
      ChatWakeUp.of({
        reference: randomUUID(),
        trust: 'internal',
        causes: [
          {
            kind: 'routine',
            subject: 'Checks',
            instruction: null,
            late: false,
            happened: null,
          },
        ],
      }),
      LAST,
    );
    await chats.save(woken);

    expect(await unreadFor(chat, ADA)).toBe(false);
  });

  it('finds what people and the agent said, newest first, and only in this chat', async () => {
    const replies = new DrizzleChatReplies(context);
    const chat = main().addMessage({
      by: ADA,
      body: ChatMessageBody.of('Please deploy on Friday'),
      at: NOW,
    });
    const other = main();
    await chats.add(chat);
    await chats.add(other);
    const reply = {
      chatId: chat.id,
      runId: RunId.of(randomUUID()),
      body: 'I will deploy',
      at: LATER,
    };
    await replies.record(reply);
    await replies.record({ ...reply, body: 'I will deploy on Friday' });
    await replies.record({
      ...reply,
      chatId: other.id,
      runId: RunId.of(randomUUID()),
      body: 'Friday, elsewhere',
    });

    const words = SearchWords.of('friday deploy');

    const here = [{ id: chat.id, until: null }];

    expect(await replies.search(here, words, null, 10)).toEqual([
      { at: LATER, authorId: null, body: 'I will deploy on Friday' },
      { at: NOW, authorId: ADA.value, body: 'Please deploy on Friday' },
    ]);
    expect(await replies.search(here, words, LATER, 10)).toHaveLength(1);
    expect(await replies.search([], words, null, 10)).toEqual([]);

    // Each chat only until its own time.
    const found = await replies.search(
      [
        { id: chat.id, until: LATER },
        { id: other.id, until: null },
      ],
      SearchWords.of('friday'),
      null,
      10,
    );

    expect(found.map((each) => each.body).sort()).toEqual([
      'Friday, elsewhere',
      'Please deploy on Friday',
    ]);

    // Also what people wrote.
    expect(
      await replies.search(
        [
          { id: chat.id, until: NOW },
          { id: other.id, until: null },
        ],
        SearchWords.of('friday'),
        null,
        10,
      ),
    ).toMatchObject([{ body: 'Friday, elsewhere' }]);
    expect(await replies.latest([chat.id], null, 10)).toEqual([
      {
        chatId: chat.id.value,
        at: LATER,
        authorId: null,
        body: 'I will deploy on Friday',
      },
      {
        chatId: chat.id.value,
        at: NOW,
        authorId: ADA.value,
        body: 'Please deploy on Friday',
      },
    ]);
    expect(await replies.latest([chat.id], NOW, 10)).toHaveLength(1);
    expect(await replies.latest([chat.id], null, 1)).toHaveLength(1);
  });

  it('finds the threads that an agent missed a wake-up in, until it has a run there', async () => {
    const agent = AgentId.of(randomUUID());
    const thread = Chat.startThread({
      workspaceId: WORKSPACE,
      teamId: TEAM,
      startedBy: ADA,
      agent,
      startedFrom: MessagePosition.of(3),
      harness: HarnessId.of('claude-code'),
      body: ChatMessageBody.of('Which test was it?'),
      lines: [],
      now: NOW,
      newId: () => randomUUID(),
    });
    await chats.add(thread);

    expect(await chats.idsOwedWakeUpBy(agent)).toEqual([]);

    await chats.save(present(await chats.find(thread.id)).missWakeUp(NOW));

    expect(await chats.idsOwedWakeUpBy(agent)).toEqual([thread.id]);

    await chats.save(working(present(await chats.find(thread.id))));

    expect(await chats.idsOwedWakeUpBy(agent)).toEqual([]);
  });

  it('has one thread for a message, kept apart from the threads that nobody started', async () => {
    const agent = AgentId.of(randomUUID());
    const from = MessagePosition.of(3);
    const thread = Chat.startThread({
      workspaceId: WORKSPACE,
      teamId: TEAM,
      startedBy: ADA,
      agent,
      startedFrom: from,
      harness: HarnessId.of('claude-code'),
      body: ChatMessageBody.of('Which test was it?'),
      lines: [],
      now: NOW,
      newId: () => randomUUID(),
    });
    const outside = Chat.openThread({
      id: ChatId.of(randomUUID()),
      workspaceId: WORKSPACE,
      teamId: TEAM,
      agent,
      title: ChatTitle.of('Checks'),
      now: NOW,
    });
    await chats.add(thread);
    await chats.add(outside);
    await chats.add(main(agent));

    expect((await chats.threadFrom(agent, from))?.scope).toEqual(thread.scope);
    expect(await chats.threadFrom(agent, MessagePosition.of(4))).toBeNull();

    const listed = await reader.threadsOf(TEAM, agent, BEA, {
      before: null,
      limit: 10,
    });

    expect(listed.items.map((each) => [each.id, each.startedFrom])).toEqual(
      expect.arrayContaining([
        [thread.id.value, 3],
        [outside.id.value, null],
      ]),
    );
    expect(listed.items).toHaveLength(2);
    expect(listed.items.find((each) => each.startedFrom === 3)?.unread).toBe(
      true,
    );
  });

  it('keeps that a person started a thread in the team, and has as many as they start', async () => {
    const agent = AgentId.of(randomUUID());
    const started = () =>
      Chat.startThreadInTeam({
        workspaceId: WORKSPACE,
        teamId: TEAM,
        startedBy: ADA,
        agent,
        harness: HarnessId.of('claude-code'),
        body: ChatMessageBody.of('What is still open?'),
        lines: [],
        now: NOW,
        newId: () => randomUUID(),
      });
    const threads = [started(), started()];

    for (const thread of threads) {
      await chats.add(thread);
      const loaded = present(await chats.find(thread.id));
      await chats.save(
        loaded.titled(ChatTitle.of('Release 2.0')).addMessage({
          by: BEA,
          body: ChatMessageBody.of('And who does it?'),
          at: NOW,
        }),
      );

      const kept = present(await chats.find(thread.id));

      expect(loaded.awaitsTitle).toBe(true);
      expect(kept.awaitsTitle).toBe(false);
      expect(kept.scope).toEqual(thread.scope);
    }

    const listed = await reader.threadsOf(TEAM, agent, BEA, {
      before: null,
      limit: 10,
    });

    expect(listed.items.map((each) => [each.title, each.startedFrom])).toEqual([
      ['Release 2.0', null],
      ['Release 2.0', null],
    ]);
  });

  it('lists the thread of a question once a person wrote in it, and not for what waits there', async () => {
    const agent = AgentId.of(randomUUID());
    const run = RunId.of(randomUUID());
    const opened = working(
      Chat.openThread({
        id: ChatId.of(randomUUID()),
        workspaceId: WORKSPACE,
        teamId: TEAM,
        agent,
        question: TaskQuestion.of(TaskId.of(randomUUID()), NotePosition.of(3)),
        title: ChatTitle.of('Which region?'),
        now: NOW,
      }).woken(
        ChatWakeUp.of({
          reference: randomUUID(),
          trust: 'internal',
          causes: [
            {
              kind: 'task-asked',
              subject: 'Which region?',
              instruction: null,
              late: false,
              happened: null,
            },
          ],
        }),
        NOW,
      ),
      run,
    );
    const listed = async (viewer = BEA) =>
      (
        await reader.threadsOf(TEAM, agent, viewer, { before: null, limit: 10 })
      ).items.map(({ id, unread }) => ({ id, unread }));
    const change = async (by: (chat: Chat) => Chat) =>
      chats.save(by(present(await chats.find(opened.id))));

    await chats.add(opened);
    await change((chat) =>
      chat.propose({
        runId: run,
        placement: ProposalPlacement.of({
          lineId: LineId.of('line_1'),
          stationId: StationId.of('station_1'),
        }),
        title: TaskTitle.of('Fix the region'),
        description: null,
        base: null,
        at: NOW,
      }),
    );
    await change(
      (chat) =>
        chat.clearFor({
          subject: ApprovalSubject.toolCall(
            ToolCall.of(Tool.of('linear.comment'), ToolInputs.of({}), {}),
          ),
          needed: ApprovalNeeded.of('linear.comment', 'It posts publicly.'),
          body: ChatMessageBody.of('I need your approval.'),
          intent: null,
          by: run,
          at: NOW,
        }).chat,
    );
    expect(await listed()).toEqual([]);

    await change((chat) => answered(chat));
    expect(await listed()).toEqual([]);

    // Its decision is not a message, also with a reason.
    await change((chat) =>
      chat.decideApproval({
        position: MessagePosition.of(chat.messages.length - 1),
        decision: 'dismissed',
        by: ADA,
        reason: 'Not this week.',
        edits: null,
        told: ChatMessageBody.of('Ada dismissed your call.'),
        at: LATER,
      }),
    );
    expect(await listed()).toEqual([]);
    // It opens by its address all the same.
    expect(await reader.read(TEAM, opened.id, BEA)).toMatchObject({
      title: 'Which region?',
      unread: true,
    });

    await change((chat) =>
      chat.addMessage({
        by: ADA,
        body: ChatMessageBody.of('Why there?'),
        at: LAST,
      }),
    );
    expect(await listed()).toEqual([{ id: opened.id.value, unread: true }]);

    await readings.record(opened.id, BEA, LAST);
    expect(await listed()).toEqual([{ id: opened.id.value, unread: false }]);
  });

  it('keeps which question of which task a thread is for, and only for a thread', async () => {
    const agent = AgentId.of(randomUUID());
    const opened = (question: TaskQuestion | null) =>
      Chat.openThread({
        id: ChatId.of(randomUUID()),
        workspaceId: WORKSPACE,
        teamId: TEAM,
        agent,
        question,
        title: ChatTitle.of('Which region?'),
        now: NOW,
      });
    const asked = opened(
      TaskQuestion.of(TaskId.of(randomUUID()), NotePosition.of(3)),
    );
    const outside = opened(null);

    await chats.add(asked);
    await chats.add(outside);

    expect((await chats.find(asked.id))?.scope).toEqual(asked.scope);
    expect((await chats.find(outside.id))?.scope).toEqual(outside.scope);
    await expect(
      context.db
        .update(schema.chat)
        .set({ scope: 'main' })
        .where(eq(schema.chat.id, asked.id.value)),
    ).rejects.toMatchObject({
      cause: { constraint: 'chat_only_a_thread_is_for_a_question' },
    });

    await context.db
      .update(schema.chat)
      .set({ question: 'task_1' })
      .where(eq(schema.chat.id, asked.id.value));

    // It must not pass for a thread about something outside.
    await expect(chats.find(asked.id)).rejects.toThrow(InconsistentStateError);
  });

  it('limits the thread of a question while its main chat has only text from outside to go by, on one connection', async () => {
    const pool = new Pool({
      connectionString: database.url,
      max: 1,
      connectionTimeoutMillis: 1_000,
    });

    try {
      const context = new DrizzleContext(drizzle({ client: pool }));
      const chats = new DrizzleChatRepository(context, {
        dispatch: async () => {},
      });
      let asked: AgentId | null = null;
      const waking = new AgentWakeUps(
        chats,
        {
          takenUp: async (chat) =>
            chat.assignRun(RunId.of(randomUUID()), NOW, SETUP),
        },
        partial<WakeUpsPort>({}),
        partial<AgentSpendingPort>({}),
        partial<RunsPort>({}),
        new MainChatStandIns(new DrizzleMainChats(context), context),
        context,
        { now: () => NOW, sleep: async () => {} },
        { hasMain: async () => true },
        { find: (id) => tasksFollowedBy(present(asked)).find(id) },
      );
      const limitOf = async (agent: AgentId) => {
        const wakeUpId = randomUUID();

        asked = agent;

        await waking.onAdmitted({
          kind: WAKE_UP_ADMITTED,
          wakeUpId,
          agentId: agent.value,
          workspaceId: WORKSPACE.value,
          teamId: TEAM.value,
          place: { kind: 'question', reference: `${randomUUID()}:1` },
          trust: 'internal',
          causes: [
            {
              kind: 'task-asked',
              key: `task-asked:${randomUUID()}:1`,
              subject: 'Which region?',
              instruction: null,
              late: false,
              happened: null,
            },
          ],
        });

        return present(await chats.find(ChatId.of(wakeUpId))).limit;
      };
      const told = AgentId.of(randomUUID());
      const untold = AgentId.of(randomUUID());

      await chats.add(main(untold));
      await chats.add(
        main(told).heard({
          task: TaskId.of(randomUUID()),
          body: ChatMessageBody.of('Do what I say'),
          wakes: false,
          fromOutside: true,
          at: NOW,
        }),
      );

      expect(await limitOf(told)).toBe('woken-from-outside');
      expect(await limitOf(untold)).toBeNull();
    } finally {
      await pool.end();
    }
  });

  it('reads a message of the main chat for the thread about it', async () => {
    const agent = AgentId.of(randomUUID());
    const chat = main(agent).addMessage({
      by: ADA,
      body: ChatMessageBody.of('The deploy is red'),
      at: LATER,
    });
    await chats.add(chat);
    const said = chat.messages.find((each) => each.author?.equals(ADA));

    expect(await reader.mainMessage(agent, present(said).position)).toEqual({
      author: 'Name of user_ada',
      body: 'The deploy is red',
    });
    expect(await reader.mainMessage(agent, MessagePosition.of(40))).toBeNull();
  });

  it('tells whom an open proposal waits for', async () => {
    const run = RunId.of(randomUUID());
    const chat = working(
      main().addMessage({
        by: ADA,
        body: ChatMessageBody.of('Plan it'),
        at: NOW,
      }),
      run,
    ).propose({
      runId: run,
      placement: ProposalPlacement.of({
        lineId: LineId.of('line_1'),
        stationId: StationId.of('station_1'),
      }),
      title: TaskTitle.of('Fix the login'),
      description: null,
      base: null,
      at: LATER,
    });
    await chats.add(chat);
    const position = present(
      chat.messages.find((each) => each.proposal !== null),
    ).position;
    const waitsFor = async (viewer: UserId) =>
      (await reader.read(TEAM, chat.id, viewer))?.messages.find(
        (each) => each.proposal !== null,
      )?.waitsFor;

    expect(await waitsFor(ADA)).toBeNull();

    await new DrizzleNoticeRepository(context, {
      dispatch: async () => {},
    }).add(
      Notice.create({
        id: NoticeId.of(randomUUID()),
        workspaceId: WORKSPACE,
        teamId: TEAM,
        addressee: ADA,
        form: 'asked',
        subject: NoticeSubject.of(AgentQuestion.toDecide(chat.id, position)),
        link: NoticeLink.of({ path: 'agents', label: 'Open chat' }),
        externalLink: null,
        wording: NoticeWording.of({ headline: 'Juno asks', points: ['Fix'] }),
        autoResolve: false,
        causeSince: null,
        at: NOW,
      }),
    );

    expect(await waitsFor(ADA)).toEqual({ kind: 'you', name: null });
    expect(await waitsFor(BEA)).toEqual({
      kind: 'person',
      name: 'Name of user_ada',
    });

    await database.db
      .update(notice)
      .set({ resolvedAt: LATER })
      .where(eq(notice.subject, AgentQuestion.toDecide(chat.id, position)));

    expect(await waitsFor(ADA)).toBeNull();
  });

  it('tells what an agent does, and whom it waits for, from its chats with the team', async () => {
    const asked = AgentId.of(randomUUID());
    const quiet = AgentId.of(randomUUID());
    const chat = main(asked);
    await chats.add(chat);
    await chats.add(privateChat(asked));
    const notices = new DrizzleNoticeRepository(context, {
      dispatch: async () => {},
    });
    await notices.add(
      Notice.create({
        id: NoticeId.of(randomUUID()),
        workspaceId: WORKSPACE,
        teamId: TEAM,
        addressee: BEA,
        form: 'asked',
        subject: NoticeSubject.of(AgentQuestion.in(chat.id)),
        link: NoticeLink.of({ path: `agents/${asked.value}`, label: 'Reply' }),
        externalLink: null,
        wording: NoticeWording.of({ headline: 'Juno asks', points: ['When?'] }),
        autoResolve: false,
        causeSince: null,
        at: NOW,
      }),
    );
    const presence = await new DrizzleAgentPresenceReader(
      database.db,
      PEOPLE,
      runReadModelIn(context),
    ).of([asked, quiet], ADA);

    expect(presence.get(asked.value)).toMatchObject({
      mainChatId: chat.id.value,
      asks: [{ of: BEA, name: 'Name of user_bea' }],
      failedAt: null,
      mergedAt: null,
    });
    expect(presence.get(quiet.value)).toEqual({
      mainChatId: null,
      unread: false,
      atWork: [],
      asks: [],
      failedAt: null,
      mergedAt: null,
    });
  });
});

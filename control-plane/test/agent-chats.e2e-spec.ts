import { randomUUID } from 'node:crypto';

import type { PersonReaderPort } from '@identity/application/ports/person-reader.port';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { AgentChats } from '@work/application/services/agent-chats.service';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { ChatSetup } from '@work/domain/value-objects/chat-setup.vo';
import { ChatTitle } from '@work/domain/value-objects/chat-title.vo';
import { HarnessSession } from '@work/domain/value-objects/harness-session.vo';
import { DrizzleChatReadings } from '@work/infrastructure/persistence/drizzle/ledgers/chat-readings.ledger';
import { DrizzleChatReader } from '@work/infrastructure/persistence/drizzle/readers/chat.reader';
import { DrizzleInboxReader } from '@work/infrastructure/persistence/drizzle/readers/inbox.reader';
import { DrizzleChatRepository } from '@work/infrastructure/persistence/drizzle/repositories/chat.repository';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';
import { runReadModelIn } from './support/run-facts';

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

const privateChat = (agent: AgentId | null, startedBy = ADA) =>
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
    { takenUp: async (chat) => chat },
    { generate: () => randomUUID() },
    { now: () => NOW, sleep: async () => {} },
    { inTransaction: (work) => context.inTransaction(work) },
    { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
  );

describe('the chats of an agent', () => {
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
      teamsJoined: new Set([TEAM.value]),
      isAdmin: true,
    });

    expect(shown.filter((each) => each.kind === 'chat')).toEqual([]);
  });

  it('lists the private chats with an agent, and those that name none for the oldest agent', async () => {
    const person = UserId.of(randomUUID());
    const agent = AgentId.of(randomUUID());
    const other = AgentId.of(randomUUID());
    const [mine, unnamed, others] = [
      privateChat(agent, person),
      privateChat(null, person),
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

  it('deletes the chat of the team with the agent, and leaves private chats to their person', async () => {
    const agent = AgentId.of(randomUUID());
    const shared = main(agent);
    const own = privateChat(agent);
    await chats.add(shared);
    await chats.add(own);

    await agentChats().letGo(agent);

    expect(await chats.find(shared.id)).toBeNull();
    expect((await chats.find(own.id))?.scope.agent).toBeNull();
  });
});

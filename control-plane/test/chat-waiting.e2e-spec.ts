import { randomUUID } from 'node:crypto';

import type { PersonReaderPort } from '@identity/application/ports/person-reader.port';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { SearchWords } from '@shared-kernel/domain/value-objects/search-words.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { HarnessSession } from '@work/domain/value-objects/harness-session.vo';
import { ProposalPlacement } from '@work/domain/value-objects/proposal-placement.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { DrizzleChatReader } from '@work/infrastructure/persistence/drizzle/readers/chat.reader';
import { DrizzleChatRepository } from '@work/infrastructure/persistence/drizzle/repositories/chat.repository';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';

let database: TestDatabase;
let chats: DrizzleChatRepository;
let reader: DrizzleChatReader;

beforeAll(async () => {
  database = await openDatabase('chat_waiting');
  const context = new DrizzleContext(database.db);

  chats = new DrizzleChatRepository(context, { dispatch: async () => {} });
  reader = new DrizzleChatReader(
    database.db,
    partial<PersonReaderPort>({ findMany: async () => new Map() }),
    { progressOf: async () => [] },
  );
}, 60_000);

afterAll(async () => {
  await database.close();
});

const WORKSPACE = randomUUID();
const TEAM = TeamId.of('team_1');
const START = new Date('2026-10-20T09:00:00.000Z');

const startedBy = (viewer: string) =>
  Chat.start({
    agent: AgentId.of('agent_juno'),
    lines: [],
    workspaceId: WorkspaceId.of(WORKSPACE),
    teamId: TEAM,
    startedBy: UserId.of(viewer),
    harness: HarnessId.of('dev'),
    body: ChatMessageBody.fromInput('Why do retries fail?'),
    now: START,
    newId: () => randomUUID(),
  });

const ended = (chat: Chat) =>
  chat.runEnded(present(chat.currentRunId), {
    session: HarnessSession.of('session_1'),
    claimedBy: null,
    lastWordsAt: null,
    endedAt: START,
  }).chat;

const repliedTo = (chat: Chat) =>
  ended(chat.assignRun(RunId.of(randomUUID()), START));

const proposedBy = (chat: Chat) => {
  const run = RunId.of(randomUUID());

  return chat.assignRun(run, START).propose({
    runId: run,
    placement: ProposalPlacement.of({
      lineId: LineId.of('line_1'),
      stationId: StationId.of('station_1'),
    }),
    title: TaskTitle.of('Back off exponentially'),
    description: null,
    base: null,
    at: new Date('2026-10-20T09:05:00.000Z'),
  });
};

const waitingOf = async (viewer: string, chat: Chat) => {
  const page = await reader.startedBy(
    TEAM,
    UserId.of(viewer),
    { before: null, limit: 20 },
    null,
  );

  return page.items.find((each) => each.id === chat.id.value);
};

describe('agent chat summaries tell whether the chat waits for the person (e2e)', () => {
  it('waits when the agent replied and nobody resolved the chat', async () => {
    const viewer = `user_${randomUUID()}`;
    const chat = repliedTo(startedBy(viewer));
    await chats.add(chat);

    expect((await waitingOf(viewer, chat))?.waitingForYou).toBe(true);
    expect((await waitingOf(viewer, chat))?.progress).toBeNull();
  });

  it('waits when a proposal is unread, even while a run works', async () => {
    const viewer = `user_${randomUUID()}`;
    const chat = proposedBy(startedBy(viewer));
    await chats.add(chat);

    expect((await waitingOf(viewer, chat))?.waitingForYou).toBe(true);
  });

  it('does not wait while a run works and nothing is unread', async () => {
    const viewer = `user_${randomUUID()}`;
    const chat = startedBy(viewer).assignRun(RunId.of(randomUUID()), START);
    await chats.add(chat);

    expect((await waitingOf(viewer, chat))?.waitingForYou).toBe(false);
  });

  it('is queued, not waiting, while the opening message has no run yet', async () => {
    const viewer = `user_${randomUUID()}`;
    const chat = startedBy(viewer);
    await chats.add(chat);
    const summary = await waitingOf(viewer, chat);

    expect(summary?.waitingForYou).toBe(false);
    expect(summary?.progress).toBe('queued');
  });

  it('does not wait once the chat is resolved', async () => {
    const viewer = `user_${randomUUID()}`;
    const chat = repliedTo(startedBy(viewer)).resolve(UserId.of(viewer), START);
    await chats.add(chat);

    expect((await waitingOf(viewer, chat))?.waitingForYou).toBe(false);
  });

  it('gives the same flag when one chat is read', async () => {
    const viewer = `user_${randomUUID()}`;
    const chat = repliedTo(startedBy(viewer));
    await chats.add(chat);

    expect(
      (await reader.read(TEAM, chat.id, UserId.of(viewer)))?.waitingForYou,
    ).toBe(true);
  });
});

describe('searching a person’s chats (e2e)', () => {
  it('finds the chats whose title holds each word, in any case, and only the person’s own', async () => {
    const viewer = `user_${randomUUID()}`;
    const retries = startedBy(viewer);
    await chats.add(retries);
    await chats.add(
      Chat.start({
        agent: AgentId.of('agent_juno'),
        lines: [],
        workspaceId: WorkspaceId.of(WORKSPACE),
        teamId: TEAM,
        startedBy: UserId.of(viewer),
        harness: HarnessId.of('dev'),
        body: ChatMessageBody.fromInput('Plan the billing export'),
        now: START,
        newId: () => randomUUID(),
      }),
    );
    await chats.add(startedBy(`user_${randomUUID()}`));

    const found = async (search: string, by = viewer) =>
      (
        await reader.startedBy(
          TEAM,
          UserId.of(by),
          { before: null, limit: 20 },
          SearchWords.of(search),
        )
      ).items.map((each) => each.id);

    expect(await found('RETRIES fail')).toEqual([retries.id.value]);
    expect(await found('retries billing')).toEqual([]);
  });
});

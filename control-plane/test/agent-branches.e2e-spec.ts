import { randomUUID } from 'node:crypto';

import type { PersonReaderPort } from '@identity/application/ports/person-reader.port';
import { DrizzleEffects } from '@platform/effects/drizzle-effects';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { MainChatStandIns } from '@work/application/services/main-chat-stand-ins.service';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import { Branch } from '@work/domain/value-objects/branch.vo';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { ChatSetup } from '@work/domain/value-objects/chat-setup.vo';
import { ChatTitle } from '@work/domain/value-objects/chat-title.vo';
import { NotePosition } from '@work/domain/value-objects/note-position.vo';
import { TaskQuestion } from '@work/domain/value-objects/task-question.vo';
import { DrizzleChatReader } from '@work/infrastructure/persistence/drizzle/readers/chat.reader';
import { DrizzleChatRepository } from '@work/infrastructure/persistence/drizzle/repositories/chat.repository';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';

const NOW = new Date('2027-01-04T12:00:00.000Z');
const WORKSPACE = WorkspaceId.of(randomUUID());
const TEAM = TeamId.of(randomUUID());
const WEB = Repository.of('acme/web');
const FIX = Branch.of('fix/retries');

let database: TestDatabase;
let chats: DrizzleChatRepository;
let reader: DrizzleChatReader;
let standIns: MainChatStandIns;

beforeAll(async () => {
  database = await openDatabase('agent_branches');
  const context = new DrizzleContext(database.db);

  chats = new DrizzleChatRepository(context, { dispatch: async () => {} });
  reader = new DrizzleChatReader(
    database.db,
    partial<PersonReaderPort>({ findMany: async () => new Map() }),
    { progressOf: async () => [] },
  );
  standIns = new MainChatStandIns(
    chats,
    reader,
    new DrizzleEffects(database.db),
    context,
  );
}, 60_000);

afterAll(async () => {
  await database.close();
});

const working = async (chat: Chat): Promise<Chat> => {
  await chats.add(
    chat.assignRun(
      RunId.of(randomUUID()),
      NOW,
      ChatSetup.of({
        harness: HarnessId.of('claude-code'),
        model: null,
        effort: null,
        repositories: [WEB],
      }),
    ),
  );

  return present(await chats.find(chat.id));
};

const mainOf = (agent: AgentId) =>
  working(
    Chat.openMain({
      workspaceId: WORKSPACE,
      teamId: TEAM,
      agent,
      title: ChatTitle.of('Juno'),
      now: NOW,
      newId: () => randomUUID(),
    }),
  );

const threadOf = (agent: AgentId, question: TaskQuestion | null) =>
  working(
    Chat.openThread({
      id: ChatId.of(randomUUID()),
      workspaceId: WORKSPACE,
      teamId: TEAM,
      agent,
      question,
      title: ChatTitle.of('Which region?'),
      now: NOW,
    }),
  );

const aQuestion = () =>
  TaskQuestion.of(TaskId.of(randomUUID()), NotePosition.of(3));

const pushOf = async (chat: Chat, ...branches: Branch[]) =>
  (
    await standIns.takenBranch(
      chat,
      present(chat.currentRunId),
      WEB,
      branches.length > 0 ? branches : [FIX],
    )
  )?.value ?? null;

const over = (chat: Chat) =>
  chats.save(
    chat.runEnded(present(chat.currentRunId), {
      session: null,
      claimedBy: null,
      lastWordsAt: null,
      endedAt: NOW,
    }).chat,
  );

describe('the branches that an agent pushes to from several chats (e2e)', () => {
  it('knows the threads for questions, and the runs of those and of the main chat', async () => {
    const agent = AgentId.of(randomUUID());
    const other = AgentId.of(randomUUID());
    const main = await mainOf(agent);
    const asked = await threadOf(agent, aQuestion());
    const outside = await threadOf(agent, null);

    await mainOf(other);
    await threadOf(other, aQuestion());

    const threads = await reader.questionThreadsOf(TEAM, agent);
    const runs = async () =>
      (await reader.runsForMain(TEAM, agent)).map((each) => each.value).sort();

    expect(threads.map((each) => each.value)).toEqual([asked.id.value]);
    expect(await runs()).toEqual(
      [main, asked].map((each) => present(each.currentRunId).value).sort(),
    );

    await over(main);

    expect(await runs()).toEqual([asked.currentRunId?.value]);
    expect((await standIns.holderOf(asked)).equals(main.id)).toBe(true);
    expect((await standIns.holderOf(outside)).equals(outside.id)).toBe(true);
  });

  it('keeps a branch for the run that pushed first, until that run is over', async () => {
    const agent = AgentId.of(randomUUID());
    const main = await mainOf(agent);
    const asked = await threadOf(agent, aQuestion());
    const outside = await threadOf(agent, null);
    const more = Branch.of('fix/retries-more');

    expect(await pushOf(main)).toBeNull();
    expect(await pushOf(main)).toBeNull();
    expect(await pushOf(outside)).toBeNull();
    expect(await pushOf(asked, more, FIX)).toBe('fix/retries');
    // The refused push took nothing.
    expect(await pushOf(main, more)).toBeNull();

    await over(main);

    expect(await pushOf(asked, more, FIX)).toBeNull();
  });

  it('lets one of two runs that push at the same moment go first', async () => {
    const agent = AgentId.of(randomUUID());
    const both = [await mainOf(agent), await threadOf(agent, aQuestion())];

    for (let at = 0; at < 20; at += 1) {
      const branch = Branch.of(`fix/${at}`);
      const answers = await Promise.all(
        both.map((each) => pushOf(each, branch)),
      );

      expect(answers.filter((each) => each === null)).toHaveLength(1);
    }
  });
});

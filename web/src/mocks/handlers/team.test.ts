import { describe, expect, it } from 'vitest';

import {
  acceptProposal,
  listChatJournalRuns,
  listChats,
  listTasks,
  listTeamMemories,
  listTeamMemorySets,
  readChat,
  readChatJournal,
  remember,
  sendChatMessage,
  startChat,
} from '@/lib/api';
import { serveMockApi } from '@/mocks/testing';
import { GROWTH_ID, PLATFORM_ID } from '@/mocks/world';

const team = { teamId: PLATFORM_ID };

const memoryKeys = async (query: Record<string, string> = {}) => {
  const { data } = await listTeamMemories({
    path: team,
    query,
    throwOnError: true,
  });
  return data.map((memory) => memory.key);
};

describe('the mock team memories', () => {
  serveMockApi();

  it('lists what each team remembers, the newest first', async () => {
    const { data: growth } = await listTeamMemories({
      path: { teamId: GROWTH_ID },
      throwOnError: true,
    });

    expect(growth.map((memory) => memory.key)).toContain('copy-voice');
    expect((await memoryKeys()).slice(0, 2)).toEqual([
      'drain-webhook-retries-first',
      'delivery/implementation/gone-is-permanent',
    ]);
  });

  it('narrows the list by line and station keys, repository and words', async () => {
    expect(await memoryKeys({ line: 'delivery' })).not.toContain(
      'drain-webhook-retries-first',
    );
    expect(
      await memoryKeys({ line: 'delivery', station: 'implementation' }),
    ).toContain('delivery/implementation/gone-is-permanent');
    expect(await memoryKeys({ repository: 'acme/worker' })).toEqual(
      expect.arrayContaining([
        'delivery/implementation/gone-is-permanent',
        'delivery/restart-staging-worker',
      ]),
    );
    expect(
      (await listTeamMemories({ path: team, throwOnError: true })).data.find(
        (each) => each.key === 'delivery/implementation/gone-is-permanent',
      ),
    ).toMatchObject({
      file: {
        repository: 'acme/handbook',
        path: 'memory/platform/delivery/implementation/gone-is-permanent.md',
      },
      writable: true,
    });
    expect(await memoryKeys({ search: 'trigram' })).toEqual([
      'delivery/implementation/search-through-trigram-index',
    ]);
  });

  it('lists the memory sets of the team, with their source folders', async () => {
    const { data } = await listTeamMemorySets({
      path: team,
      throwOnError: true,
    });

    expect(
      data.find((each) => each.setId === 'set_platform_delivery'),
    ).toMatchObject({
      line: 'delivery',
      station: null,
      source: { repository: 'acme/handbook', path: 'memory/platform/delivery' },
      writable: true,
    });
  });

  it('takes a memory an agent requests to remember', async () => {
    const { data } = await remember({
      path: { runId: 'run_retries_3' },
      body: { body: 'The consumer test needs Redis running.' },
      throwOnError: true,
    });

    expect(data.state).toBe('proposed');
  });
});

describe('the mock agent chats', () => {
  serveMockApi();

  it('lists the chats and opens one with its journal', async () => {
    const { data: chats } = await listChats({ path: team, throwOnError: true });
    const { data: chat } = await readChat({
      path: { ...team, chatId: 'chat_retries' },
      throwOnError: true,
    });
    const { data: runs } = await listChatJournalRuns({
      path: { ...team, chatId: 'chat_retries' },
      throwOnError: true,
    });
    const { data: journal } = await readChatJournal({
      path: {
        ...team,
        chatId: 'chat_retries',
        runId: runs.at(-1)?.runId ?? '',
      },
      throwOnError: true,
    });

    expect(chats.items.map((each) => each.id)).toContain('chat_retries');
    expect(chat.title).toBe('Why do retries pile up?');
    expect(chat.messages.some((each) => each.proposal?.state === 'open')).toBe(
      true,
    );
    expect(journal.flatMap((each) => each.steps).at(-1)?.kind).toBe('message');
  });

  it('turns an accepted proposal into a task at its station', async () => {
    await acceptProposal({
      path: { ...team, chatId: 'chat_retries', position: 2 },
      throwOnError: true,
    });
    const { data: chat } = await readChat({
      path: { ...team, chatId: 'chat_retries' },
      throwOnError: true,
    });
    const { data: tasks } = await listTasks({ path: team, throwOnError: true });
    const proposal = chat.messages[2]?.proposal;

    expect(proposal?.state).toBe('created');
    expect(
      tasks.items.find((each) => each.id === proposal?.taskId)?.stationId,
    ).toBe('station_spec');
  });

  it('starts a chat about a target station and answers the message', async () => {
    const { data: started } = await startChat({
      path: team,
      body: {
        agentId: 'juno',
        harness: 'claude-code',
        body: 'Why are its pull requests so large?',
        targetStation: 'station_implementation',
      },
      throwOnError: true,
    });
    await sendChatMessage({
      path: { ...team, chatId: started.id },
      body: { body: 'Draft the prompt change.' },
      throwOnError: true,
    });
    const { data: runs } = await listChatJournalRuns({
      path: { ...team, chatId: started.id },
      throwOnError: true,
    });
    const { data: journal } = await readChatJournal({
      path: { ...team, chatId: started.id, runId: runs[1]?.runId ?? '' },
      throwOnError: true,
    });

    expect(started.targetStation?.stationName).toBe('Implementation');
    expect(runs).toHaveLength(2);
    expect(journal.map((each) => each.runId)).toEqual([runs[1]?.runId]);
  });
});

describe('the mock team area in an empty workspace', () => {
  serveMockApi('empty');

  it('answers empty', async () => {
    const { data: memories } = await listTeamMemories({
      path: team,
      throwOnError: true,
    });
    const { data: chats } = await listChats({ path: team, throwOnError: true });
    const { response } = await readChat({
      path: { ...team, chatId: 'chat_retries' },
    });

    expect(memories).toEqual([]);
    expect(chats).toEqual({ items: [], next: null });
    expect(response?.status).toBe(404);
  });
});

import { describe, expect, it } from 'vitest';

import {
  conversationActivityOf,
  agentEntriesOf,
  replyCount,
  threadPlacesOf,
  turnsOf,
} from '@/lib/agent-entries';
import type { ChatMessageResponseDto } from '@/lib/api';
import { chatWith } from '@/mocks/world/agent-pages';
import { FLAKY_TESTS } from '@/mocks/world/artifacts';
import { SAM } from '@/mocks/world/people';
import { chatTurn, messageBy } from '@/mocks/world/team-chats';

const AT = '2026-12-01T09:00:00.000Z';
const LATER = '2026-12-01T10:00:00.000Z';

const asked = (
  position: number,
  at: string,
  runId: string | null,
): ChatMessageResponseDto => ({
  ...messageBy(SAM, position, 'Why is it red?', at),
  takenUpBy: runId,
});

const entries = (
  messages: ChatMessageResponseDto[],
  journals: ReturnType<typeof chatTurn>[],
  work = false,
) =>
  agentEntriesOf({
    chat: chatWith('juno', { messages }).chat,
    journals,
    runs: [],
    artifacts: [
      {
        ...FLAKY_TESTS,
        versions: [{ ...FLAKY_TESTS.versions[0], runId: 'run_1' }],
      },
    ],
    work,
  });

const TURN = chatTurn('run_1', AT, [
  { kind: 'tool', text: 'gh run list', tool: 'bash' },
  { kind: 'message', text: 'Two tests.' },
]);

describe('agentEntriesOf', () => {
  it('shows what the agent said, with what it published, and not its work', () => {
    const [person, agent] = entries([asked(0, AT, 'run_1')], [TURN]);

    expect(person.kind).toBe('person');
    expect(agent).toMatchObject({
      kind: 'agent',
      origin: 0,
      published: [{ artifactId: FLAKY_TESTS.id }],
    });
    expect(
      agent.kind === 'agent' && agent.moments.map((each) => each.kind),
    ).toEqual(['answered']);
  });

  it('shows the work in a private chat', () => {
    const [, agent] = entries([asked(0, AT, 'run_1')], [TURN], true);

    expect(
      agent.kind === 'agent' && agent.moments.map((each) => each.kind),
    ).toEqual(['worked', 'answered']);
  });

  it('hides the run of a quiet wake-up and folds such checks into one line', () => {
    const quiet = (position: number): ChatMessageResponseDto => ({
      ...messageBy(null, position, '', AT),
      kind: 'wake-up',
      takenUpBy: 'run_1',
      wakeUp: {
        causes: [{ kind: 'routine', subject: 'Read the builds', late: false }],
        quiet: 'All green.',
        tookTooLong: false,
      },
    });

    const shown = entries([quiet(0), quiet(1)], [TURN], true);

    expect(shown).toHaveLength(1);
    expect(shown[0]).toMatchObject({
      kind: 'line',
      moment: { kind: 'checked', checks: [{}, {}] },
    });
  });

  it('says that Spotlight stopped an answer that took too long', () => {
    const [line] = entries(
      [
        {
          ...messageBy(null, 0, '', AT),
          kind: 'wake-up',
          takenUpBy: 'run_1',
          wakeUp: {
            causes: [
              { kind: 'task-asked', subject: 'Fix the build', late: false },
            ],
            quiet: null,
            tookTooLong: true,
          },
        },
      ],
      [TURN],
      true,
    );

    expect(line).toMatchObject({
      kind: 'line',
      moment: {
        kind: 'woke',
        subject: 'Fix the build',
        count: 1,
        tookTooLong: true,
      },
    });
  });

  it('joins looks that were skipped for the same reason, and names each task once', () => {
    const skipped = (
      position: number,
      because: 'paused' | 'at-ceiling',
      task = position,
    ) => ({
      ...messageBy(null, position, '', AT),
      kind: 'look-skipped' as const,
      skippedLook: {
        because,
        tasks: [{ id: `task_${task}`, title: 'Remove the old login' }],
      },
    });

    expect(
      entries(
        [
          skipped(0, 'paused'),
          skipped(1, 'paused'),
          skipped(3, 'paused', 0),
          skipped(2, 'at-ceiling'),
        ],
        [],
        true,
      ),
    ).toMatchObject([
      { moment: { look: { tasks: [{ id: 'task_0' }, { id: 'task_1' }] } } },
      { moment: { look: { tasks: [{ id: 'task_2' }] } } },
    ]);
  });
});

describe('threadPlacesOf', () => {
  it('puts a thread below the last thing about its message', () => {
    const all = entries([asked(0, AT, 'run_1'), asked(1, LATER, null)], [TURN]);
    const places = threadPlacesOf(all);

    expect(places.get(0)).toBe(all[1].id);
    expect(places.get(1)).toBe(all[2].id);
  });
});

describe('replyCount', () => {
  it('counts each message, and an answer once however often it is about to come', () => {
    const waiting = agentEntriesOf({
      chat: chatWith('juno', {
        messages: [asked(0, AT, 'run_1'), asked(1, LATER, 'run_2')],
        progress: 'in-progress',
        runId: 'run_2',
      }).chat,
      journals: [TURN],
      runs: [],
      artifacts: [],
      work: false,
    });

    expect(replyCount(waiting)).toBe(3);
  });
});

describe('replyCount, before the journals of older runs load', () => {
  it('counts a run that answered, and none that only worked', () => {
    const run = (runId: string, messageCount: number) => ({
      runId,
      createdAt: LATER,
      stepCount: 2,
      messageCount,
    });
    const unloaded = agentEntriesOf({
      chat: chatWith('juno', {
        messages: [asked(0, AT, 'run_1'), asked(1, AT, 'run_2')],
      }).chat,
      journals: [],
      runs: [run('run_1', 1), run('run_2', 0)],
      artifacts: [],
      work: false,
    });

    expect(replyCount(unloaded)).toBe(3);
  });
});

describe('signature', () => {
  const signatureIn = (scope: 'main' | 'private') => {
    const { chat } = chatWith('juno', {
      scope,
      messages: [{ ...asked(0, AT, null), author: null }],
    });
    const [entry] = agentEntriesOf({
      chat,
      journals: [],
      runs: [],
      artifacts: [],
      work: false,
    });

    return entry.kind === 'person' ? entry.signature : undefined;
  };

  it('is there for somebody who is gone, but not in a private chat', () => {
    expect(signatureIn('main')).toMatchObject({ name: '' });
    expect(signatureIn('private')).toBeNull();
  });
});

describe('turnsOf', () => {
  const NEXT_DAY = '2026-12-03T09:00:00.000Z';

  it('keeps an answer below its message', () => {
    const turns = turnsOf(
      entries([asked(0, AT, 'run_1'), asked(1, LATER, null)], [TURN]),
    );

    expect(
      turns.map((turn) => turn.entries.map((entry) => entry.kind)),
    ).toEqual([['person', 'agent'], ['person']]);
    expect(turns.map((turn) => turn.newDay)).toEqual([true, false]);
  });

  it('puts what the agent says on another day in a turn of its own', () => {
    const turns = turnsOf(
      entries(
        [asked(0, AT, 'run_1')],
        [
          chatTurn('run_1', NEXT_DAY, [
            { kind: 'message', text: 'Two tests.' },
          ]),
        ],
      ),
    );

    expect(turns.map((turn) => turn.newDay)).toEqual([true, true]);
  });

  it('puts late answers to different messages in turns of their own', () => {
    const turns = turnsOf(
      entries(
        [asked(0, AT, 'run_1'), asked(1, '2026-12-01T09:02:00.000Z', 'run_2')],
        [
          chatTurn('run_1', LATER, [{ kind: 'message', text: 'Two tests.' }]),
          chatTurn('run_2', '2026-12-01T10:05:00.000Z', [
            { kind: 'message', text: 'It is green.' },
          ]),
        ],
      ),
    );

    expect(
      turns.map((turn) => turn.entries.map((entry) => entry.origin)),
    ).toEqual([[0], [1], [0], [1]]);
  });

  it('opens a day in a thread only where it is not the day it started', () => {
    const replies = entries([asked(0, LATER, null)], []);

    expect(turnsOf(replies, AT)[0].newDay).toBe(false);
    expect(turnsOf(replies, NEXT_DAY)[0].newDay).toBe(true);
  });
});

describe('conversationActivityOf', () => {
  const messages = [asked(0, AT, 'run_1')];
  const said = entries(messages, [TURN], true);

  it('shows the last work as live while the agent answers', () => {
    const { chat } = chatWith('juno', {
      messages,
      progress: 'in-progress',
      runId: 'run_1',
    });

    const working = entries(
      messages,
      [
        chatTurn('run_1', AT, [
          { kind: 'tool', text: 'gh run list', tool: 'bash' },
        ]),
      ],
      true,
    );

    expect(
      conversationActivityOf(chat, working, { mood: 'idle' }),
    ).toMatchObject({
      progress: 'in-progress',
      live: { kind: 'worked' },
      working: true,
      resting: undefined,
    });
  });

  it('rests in the team chat while its run elsewhere is only queued', () => {
    const team = chatWith('juno', { messages, scope: 'main' }).chat;

    expect(
      conversationActivityOf(team, said, { mood: 'queued' }),
    ).toMatchObject({
      working: false,
      resting: said[1],
    });
    expect(
      conversationActivityOf(team, said, { mood: 'working' }).working,
    ).toBe(true);
  });

  it('rests in the team chat while it works in a thread', () => {
    const team = chatWith('juno', { messages, scope: 'main' }).chat;

    expect(
      conversationActivityOf(team, said, {
        mood: 'working',
        inThread: { kind: 'you', name: null },
      }),
    ).toMatchObject({ working: false, resting: said[1] });
  });

  it('rests at what it said last, only in the team chat', () => {
    const team = chatWith('juno', { messages, scope: 'main' }).chat;
    const thread = chatWith('juno', { messages, scope: 'thread' }).chat;

    expect(conversationActivityOf(team, said, { mood: 'idle' }).resting).toBe(
      said[1],
    );
    expect(
      conversationActivityOf(thread, said, { mood: 'idle' }).resting,
    ).toBeUndefined();
  });
});

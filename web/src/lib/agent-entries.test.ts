import { describe, expect, it } from 'vitest';

import {
  agentEntriesOf,
  saidIn,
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
      },
    });

    const shown = entries([quiet(0), quiet(1)], [TURN], true);

    expect(shown).toHaveLength(1);
    expect(shown[0]).toMatchObject({
      kind: 'line',
      moment: { kind: 'checked', checks: [{}, {}] },
    });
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

describe('saidIn', () => {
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

    expect(saidIn(waiting)).toBe(3);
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
});

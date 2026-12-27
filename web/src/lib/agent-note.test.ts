import { describe, expect, it } from 'vitest';

import { byAgent, lastAgentAnswer } from '@/lib/agent-note';
import type { Note } from '@/lib/inbox';
import { partial } from '@/test/partial';

const JUNO = { id: 'juno', name: 'Juno' };

const note = (position: number, over: Partial<Note>): Note =>
  partial<Note>({
    position,
    kind: 'answered',
    form: 'words',
    voice: 'agent',
    agent: JUNO,
    ...over,
  });

describe('byAgent', () => {
  it('knows an agent’s note from a station’s and a person’s', () => {
    expect(byAgent(note(0, {}))).toBe(true);
    expect(byAgent(note(0, { voice: 'station', agent: null }))).toBe(false);
    expect(byAgent(note(0, { voice: 'person', agent: null }))).toBe(false);
  });
});

describe('lastAgentAnswer', () => {
  it('finds the last answer, past later words to the team', () => {
    expect(
      lastAgentAnswer([
        note(1, {}),
        note(2, {}),
        note(3, { kind: 'message', form: 'agent-talk' }),
        note(4, { voice: 'person', agent: null }),
      ]),
    ).toBe(2);
  });

  it('finds none where no agent answered', () => {
    expect(
      lastAgentAnswer([note(1, { voice: 'person', agent: null })]),
    ).toBeNull();
  });
});

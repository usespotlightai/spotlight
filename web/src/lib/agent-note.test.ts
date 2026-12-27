import { describe, expect, it } from 'vitest';

import { taggedAtWork } from '@/lib/agent-note';
import type { Note } from '@/lib/inbox';
import { partial } from '@/test/partial';

const JUNO = { id: 'agent_juno', name: 'Juno' };
const MILO = { id: 'agent_milo', name: 'Milo' };

const tagging = (...tagged: Note['tagged']) =>
  partial<Note>({ voice: 'person', agent: null, tagged });
const by = (agent: NonNullable<Note['agent']>) =>
  partial<Note>({ voice: 'agent', agent, tagged: [] });

describe('taggedAtWork', () => {
  it('names each tagged agent until it replies', () => {
    expect(taggedAtWork([tagging(JUNO, MILO)])).toEqual([JUNO, MILO]);
    expect(taggedAtWork([tagging(JUNO, MILO), by(JUNO)])).toEqual([MILO]);
  });

  it('names an agent again when a person tags it again', () => {
    expect(taggedAtWork([tagging(JUNO), by(JUNO), tagging(JUNO)])).toEqual([
      JUNO,
    ]);
  });
});

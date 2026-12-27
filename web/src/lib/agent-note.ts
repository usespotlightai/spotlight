import type { Note } from '@/lib/inbox';

type AgentNote = Note & { readonly agent: NonNullable<Note['agent']> };

export const byAgent = (note: Note): note is AgentNote =>
  note.voice === 'agent' && note.agent !== null;

// A correction is about the last answer an agent gave the line.
export const lastAgentAnswer = (notes: readonly Note[]): number | null =>
  notes.findLast((note) => byAgent(note) && note.kind === 'answered')
    ?.position ?? null;

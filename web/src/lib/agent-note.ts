import type { Note } from '@/lib/inbox';

export type AgentNote = Note & { readonly agent: NonNullable<Note['agent']> };

export const byAgent = (note: Note): note is AgentNote =>
  note.voice === 'agent' && note.agent !== null;

/** What an agent thinks of the request at that position, which people decide on. */
export const agentViewOn = (
  notes: readonly Note[],
  request: number,
): AgentNote | null =>
  notes.filter((note) => note.viewOn === request).findLast(byAgent) ?? null;

export type WordsToAgent = Note & {
  readonly author: NonNullable<Note['author']>;
};

/** A person wrote it to a named agent, so the line never read it. */
export const toAgent = (note: Note): note is WordsToAgent =>
  note.form === 'agent-talk' && note.voice === 'person' && note.author !== null;

/** The agents that a person tagged and that have not replied yet. Each replies, also when it cannot answer. */
export const taggedAtWork = (
  notes: readonly Note[],
): readonly AgentNote['agent'][] => {
  const waiting = new Map<string, AgentNote['agent']>();

  for (const note of notes) {
    for (const agent of note.tagged) {
      waiting.set(agent.id, agent);
    }
    // A server from before this field sends none.
    if (byAgent(note) && typeof note.viewOn !== 'number') {
      waiting.delete(note.agent.id);
    }
  }

  return [...waiting.values()];
};

// A correction is about the last answer an agent gave the line.
export const lastAgentAnswer = (notes: readonly Note[]): number | null =>
  notes.findLast((note) => byAgent(note) && note.kind === 'answered')
    ?.position ?? null;

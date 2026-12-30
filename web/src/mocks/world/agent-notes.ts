import type { NoteResponseDto } from '@/lib/api';
import { hoursAgo } from '@/mocks/clock';
import { api, json } from '@/mocks/http';
import { useHandlers } from '@/mocks/overrides';
import { withAgents } from '@/mocks/world/agents';
import { inboxStore } from '@/mocks/world/inbox-store';

export const ANSWERED_BY_AGENT_ID = 'task_rate_limits:0';

const JUNO = { id: 'juno', name: 'Juno' };

export const JUNOS_THREAD_ID = 'chat_juno_rate_limits';

/** A question that Juno had first, in a thread of its own, and that a person then gave to Juno: answered, or still in Juno’s hands. */
export const withAgentNotes = (answered = true, isDeleted = false): void => {
  withAgents();

  for (const entry of inboxStore().entries) {
    if (entry.kind !== 'task' || entry.id !== ANSWERED_BY_AGENT_ID) {
      continue;
    }

    const last = entry.notes.at(-1);
    if (!last) {
      continue;
    }

    const question = entry.notes.findLast((note) => note.kind === 'asked');
    if (question) {
      question.agentThread = {
        chatId: JUNOS_THREAD_ID,
        agentId: isDeleted ? 'deleted' : JUNO.id,
      };
    }

    const said = (
      nth: number,
      over: Pick<NoteResponseDto, 'kind' | 'form' | 'body'> &
        Partial<NoteResponseDto>,
    ): NoteResponseDto => ({
      ...last,
      position: last.position + nth,
      voice: 'agent',
      agent: JUNO,
      tagged: [],
      runId: null,
      attachments: [],
      approval: null,
      connection: null,
      agentThread: null,
      at: hoursAgo(1 - nth / 4),
      ...over,
    });
    const notes = [
      said(0.5, {
        position: last.position + 1,
        kind: 'message',
        form: 'agent-talk',
        voice: 'person',
        agent: null,
        tagged: [JUNO],
        author: { id: 'ada', name: 'Ada Lovelace', image: null },
        body: '@Juno can you answer this?',
      }),
      said(1, {
        position: last.position + 2,
        kind: 'message',
        form: 'agent-talk',
        body: 'I’m checking how customers share keys before I answer this.',
      }),
      said(2, {
        position: last.position + 3,
        kind: 'answered',
        form: 'words',
        body: 'Keep the limit per API key. Two customers share one address, so a limit per address would block both.',
      }),
    ].slice(0, answered ? undefined : 1);

    entry.notes.push(...notes);
    useHandlers(
      api.get('/teams/:teamId/tasks/:taskId/notes', () => json(notes)),
    );
  }
};

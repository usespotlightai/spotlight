import type { NoteResponseDto } from '@/lib/api';
import { hoursAgo } from '@/mocks/clock';
import { api, json } from '@/mocks/http';
import { useHandlers } from '@/mocks/overrides';
import { withAgents } from '@/mocks/world/agents';
import { inboxStore } from '@/mocks/world/inbox-store';

export const ANSWERED_BY_AGENT_ID = 'task_rate_limits:0';

const JUNO = { id: 'juno', name: 'Juno' };

/** A question of a station that Juno answered. */
export const withAgentNotes = (): void => {
  withAgents();

  for (const entry of inboxStore().entries) {
    if (entry.kind !== 'task' || entry.id !== ANSWERED_BY_AGENT_ID) {
      continue;
    }

    const last = entry.notes.at(-1);
    if (!last) {
      continue;
    }

    const said = (
      nth: number,
      over: Pick<NoteResponseDto, 'kind' | 'form' | 'body'>,
    ): NoteResponseDto => ({
      ...last,
      position: last.position + nth,
      voice: 'agent',
      agent: JUNO,
      runId: null,
      attachments: [],
      approval: null,
      connection: null,
      at: hoursAgo(1 - nth / 4),
      ...over,
    });
    const notes = [
      said(1, {
        kind: 'message',
        form: 'agent-talk',
        body: 'I’m checking how customers share keys before I answer this.',
      }),
      said(2, {
        kind: 'answered',
        form: 'words',
        body: 'Keep the limit per API key. Two customers share one address, so a limit per address would block both.',
      }),
    ];

    entry.notes.push(...notes);
    useHandlers(
      api.get('/teams/:teamId/tasks/:taskId/notes', () => json(notes)),
    );
  }
};

import type { NoteResponseDto } from '@/lib/api';
import { hoursAgo } from '@/mocks/clock';
import { api, json } from '@/mocks/http';
import { useHandlers } from '@/mocks/overrides';
import { withAgents } from '@/mocks/world/agents';
import { inboxStore } from '@/mocks/world/inbox-store';

export const ANSWERED_BY_AGENT_ID = 'task_rate_limits:0';

const JUNO = { id: 'juno', name: 'Juno' };

export const JUNOS_THREAD_ID = 'chat_juno_rate_limits';

/** A request that people have, with what Juno thinks of it once it said so. */
export const withAgentView = (said = true): void => {
  withAgents();

  const entry = inboxStore().entries.find(
    ({ kind, id }) => kind === 'task' && id === ANSWERED_BY_AGENT_ID,
  );
  const last = entry?.kind === 'task' ? entry.notes.at(-1) : undefined;

  if (entry?.kind !== 'task' || !last) {
    return;
  }

  const added: NoteResponseDto[] = [
    {
      ...last,
      position: last.position + 1,
      viewOn: null,
      kind: 'asked',
      form: 'approval',
      voice: 'station',
      agent: null,
      author: null,
      tagged: [],
      attachments: [],
      connection: null,
      agentThread: null,
      body: 'Approval needed to use sentry.resolve-issue.',
      at: hoursAgo(1),
      approval: {
        kind: 'tool-call',
        name: 'sentry.resolve-issue',
        because: 'It resolves the issue in Sentry for the whole organization.',
        inputs: [{ name: 'issue', value: 'TIDEPOOL-API-1' }],
        status: 'pending',
        edited: null,
        intent: 'resolve the issue in Sentry, now that the fix is live',
        askedOf: null,
      },
    },
  ];

  if (said) {
    added.push({
      ...last,
      position: last.position + 2,
      viewOn: last.position + 1,
      kind: 'message',
      form: 'agent-talk',
      voice: 'agent',
      agent: JUNO,
      author: null,
      tagged: [],
      runId: null,
      attachments: [],
      approval: null,
      connection: null,
      agentThread: null,
      body: 'I recommend that you approve it. The error did not come back since the deploy two hours ago.',
      at: hoursAgo(0.5),
    });
  }

  entry.notes.push(...added);
  useHandlers(
    api.get('/teams/:teamId/tasks/:taskId/notes', () => json(entry.notes)),
  );
};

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

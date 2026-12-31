import { AgentNoteTag } from '@/components/features/inbox/conversation/AgentNoteTag';
import { AgentWords } from '@/components/features/inbox/conversation/AgentWords';
import type { AgentNote } from '@/lib/agent-note';

type AgentViewProps = {
  note: AgentNote;
  teamId: string | undefined;
};

/** What the agent of a task thinks of a request that people decide on. */
export function AgentView({ note, teamId }: AgentViewProps) {
  return (
    <div className="mt-3 flex flex-col gap-1.5 border-border border-t pt-3">
      <AgentNoteTag agent={note.agent} teamId={teamId} />
      <AgentWords note={note} />
    </div>
  );
}

import { DayMarker } from '@/components/features/agents/DayMarker';
import { TimeMarker } from '@/components/features/inbox/conversation/TimeMarker';
import type { AgentEntry } from '@/lib/agent-entries';

/** Opens a new day. What an agent says has its own time beside its name. */
export function EntryDay({ entry }: { entry: AgentEntry }) {
  return entry.kind === 'agent' ? (
    <DayMarker at={entry.at} />
  ) : (
    <TimeMarker at={entry.at} />
  );
}

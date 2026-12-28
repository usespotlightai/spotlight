import { TimeMarker } from '@/components/features/inbox/conversation/TimeMarker';
import { DayMarker } from '@/components/shared/DayMarker';
import { type AgentEntry, hasHeader } from '@/lib/agent-entries';

/** Opens a new day. An entry with a header has its own time there. */
export function EntryDay({ entry }: { entry: AgentEntry }) {
  return hasHeader(entry) ? (
    <DayMarker at={entry.at} />
  ) : (
    <TimeMarker at={entry.at} />
  );
}

import { useSearchParams } from 'react-router';

import { TeamMemoryResults } from '@/components/features/memory/TeamMemoryResults';
import { useLines } from '@/hooks/api/useLines';
import { useTeamMemories } from '@/hooks/api/useTeamMemories';
import { FOCUS_PARAM, filterOf } from '@/lib/memory';

type TeamMemoryProps = {
  teamId: string;
};

export function TeamMemory({ teamId }: TeamMemoryProps) {
  const [params] = useSearchParams();
  const filter = filterOf(params);
  const memories = useTeamMemories(teamId, filter);
  const lines = useLines(teamId);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <TeamMemoryResults
        filter={filter}
        opened={params.get(FOCUS_PARAM)}
        lines={lines}
        memories={memories}
      />
    </div>
  );
}

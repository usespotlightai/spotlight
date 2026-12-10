import { ProposedMemoryCard } from '@/components/features/inbox/memories/ProposedMemoryCard';
import { useRejectMemory } from '@/hooks/api/useRejectMemory';
import type { ProposedMemory } from '@/lib/memory';
import { runPath } from '@/lib/run';

type MemoryDecisionProps = {
  slug: string;
  teamId: string;
  taskId: string;
  runId: string;
  runTitle: string;
  memory: ProposedMemory;
  position: number;
};

export function MemoryDecision({
  slug,
  teamId,
  taskId,
  runId,
  runTitle,
  memory,
  position,
}: MemoryDecisionProps) {
  const reject = useRejectMemory();

  return (
    <ProposedMemoryCard
      memory={memory}
      position={position}
      run={{ path: runPath(slug, teamId, runId), title: runTitle }}
      pending={reject.isPending}
      onReject={() =>
        reject.mutate({ slug, teamId, taskId, runId, memoryId: memory.id })
      }
    />
  );
}

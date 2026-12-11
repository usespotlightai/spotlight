import { ProposedMemoryCard } from '@/components/features/inbox/memories/ProposedMemoryCard';
import { useAcceptMemory } from '@/hooks/api/useAcceptMemory';
import { useRejectMemory } from '@/hooks/api/useRejectMemory';
import {
  draftFailureOf,
  type MemoryDraftFailure,
  type ProposedMemory,
} from '@/lib/memory';
import { runPath } from '@/lib/run';

type MemoryDecisionProps = {
  slug: string;
  teamId: string;
  taskId: string;
  runId: string;
  runTitle: string;
  memory: ProposedMemory;
  failures: readonly MemoryDraftFailure[];
  position: number;
};

export function MemoryDecision({
  slug,
  teamId,
  taskId,
  runId,
  runTitle,
  memory,
  failures,
  position,
}: MemoryDecisionProps) {
  const accept = useAcceptMemory();
  const reject = useRejectMemory();

  return (
    <ProposedMemoryCard
      memory={memory}
      failure={draftFailureOf(memory, failures)}
      position={position}
      run={{ path: runPath(slug, teamId, runId), title: runTitle }}
      pending={accept.isPending || reject.isPending}
      onAccept={() =>
        accept.mutate({ slug, teamId, taskId, runId, memoryId: memory.id })
      }
      onReject={() =>
        reject.mutate({ slug, teamId, taskId, runId, memoryId: memory.id })
      }
    />
  );
}

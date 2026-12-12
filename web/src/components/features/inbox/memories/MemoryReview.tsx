import { MemoryDecision } from '@/components/features/inbox/memories/MemoryDecision';
import { Dockable } from '@/components/shared/decision-tray/Dockable';
import {
  type MemoryDraftFailure,
  memoryDecisionId,
  type ProposedMemory,
} from '@/lib/memory';

type MemoryReviewProps = {
  slug: string;
  teamId: string;
  taskId: string;
  runId: string;
  runTitle: string;
  memories: readonly ProposedMemory[];
  failures: readonly MemoryDraftFailure[];
};

export function MemoryReview({
  memories,
  failures,
  ...about
}: MemoryReviewProps) {
  return (
    <ul className="flex flex-col gap-3">
      {memories.map((memory, at) => (
        <li key={memory.id}>
          <Dockable id={memoryDecisionId(memory)}>
            <MemoryDecision
              {...about}
              memory={memory}
              failures={failures}
              position={at + 1}
            />
          </Dockable>
        </li>
      ))}
    </ul>
  );
}

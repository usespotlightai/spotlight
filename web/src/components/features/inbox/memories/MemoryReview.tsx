import { MemoryDecision } from '@/components/features/inbox/memories/MemoryDecision';
import { Dockable } from '@/components/shared/decision-tray/Dockable';
import { memoryDecisionId, type ProposedMemory } from '@/lib/memory';

type MemoryReviewProps = {
  slug: string;
  teamId: string;
  taskId: string;
  runId: string;
  runTitle: string;
  memories: readonly ProposedMemory[];
};

export function MemoryReview({ memories, ...about }: MemoryReviewProps) {
  return (
    <ul className="flex flex-col gap-3">
      {memories.map((memory, at) => (
        <li key={memory.id}>
          <Dockable id={memoryDecisionId(memory)}>
            <MemoryDecision {...about} memory={memory} position={at + 1} />
          </Dockable>
        </li>
      ))}
    </ul>
  );
}

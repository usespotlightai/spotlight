import { MemoryDecision } from '@/components/features/inbox/memories/MemoryDecision';
import { useMemoryReviews } from '@/hooks/api/useMemoryReview';
import type { DockedDecision } from '@/lib/decision-tray';
import { t } from '@/lib/i18n';
import { copyable, memoryDecisionId, undecided } from '@/lib/memory';

type DockedMemoriesOf = {
  slug: string;
  teamId: string;
  taskId: string;
  runIds: readonly string[];
  runTitle: string;
};

export function useDockedMemories({
  slug,
  teamId,
  taskId,
  runIds,
  runTitle,
}: DockedMemoriesOf): DockedDecision[] {
  const reviews = useMemoryReviews(teamId, taskId, runIds);

  return runIds.flatMap((runId, run) =>
    (reviews[run]?.data?.memories ?? []).flatMap(
      (memory, at): DockedDecision[] =>
        undecided(memory) || copyable(memory)
          ? [
              {
                id: memoryDecisionId(memory),
                kind: t('inbox.useDockedMemories.kind'),
                label: t('inbox.useDockedMemories.label', {
                  number: at + 1,
                }),
                groupId: 'memories',
                group: t('inbox.useDockedMemories.group'),
                content: (
                  <MemoryDecision
                    slug={slug}
                    teamId={teamId}
                    taskId={taskId}
                    runId={runId}
                    runTitle={runTitle}
                    memory={memory}
                    failures={reviews[run]?.data?.failures ?? []}
                    mayDecide={reviews[run]?.data?.mayDecide}
                    position={at + 1}
                  />
                ),
              },
            ]
          : [],
    ),
  );
}

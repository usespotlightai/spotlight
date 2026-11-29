import { DecisionButton } from '@/components/shared/DecisionButton';
import { DecisionCard } from '@/components/shared/DecisionCard';
import { DecisionControls } from '@/components/shared/DecisionControls';
import { DecisionHeader } from '@/components/shared/DecisionHeader';
import { DecisionTitle } from '@/components/shared/DecisionTitle';
import { Mention } from '@/components/shared/Mention';
import { Sentence } from '@/components/shared/Sentence';
import { useCloseTask } from '@/hooks/api/useCloseTask';
import type { ClosableTask } from '@/hooks/useClosableTask';

type CloseTaskSuggestionProps = {
  slug: string;
  teamId: string;
  station: string;
  closable: ClosableTask;
};

export function CloseTaskSuggestion({
  slug,
  teamId,
  station,
  closable: { line, task, completed },
}: CloseTaskSuggestionProps) {
  const close = useCloseTask();

  return (
    <DecisionCard aria-label="Close the task">
      <DecisionHeader
        title={<DecisionTitle status="pending">Close the task?</DecisionTitle>}
      />

      <Sentence>
        <Mention>{station}</Mention> thinks the work is done. Closing moves it
        to <Mention>{completed.name}</Mention>.
      </Sentence>

      <DecisionControls>
        <DecisionButton
          variant="default"
          disabled={close.isPending}
          aria-label="Close the task"
          onClick={() =>
            close.mutate({
              slug,
              teamId,
              lineId: line.id,
              taskId: task.id,
              revision: task.revision,
              completedStationId: completed.id,
            })
          }
        >
          {close.isPending ? 'Closing…' : 'Close'}
        </DecisionButton>
      </DecisionControls>
    </DecisionCard>
  );
}

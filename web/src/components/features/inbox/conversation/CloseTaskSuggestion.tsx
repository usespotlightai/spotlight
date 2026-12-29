import { DecisionButton } from '@/components/shared/DecisionButton';
import { DecisionCard } from '@/components/shared/DecisionCard';
import { DecisionControls } from '@/components/shared/DecisionControls';
import { DecisionHeader } from '@/components/shared/DecisionHeader';
import { DecisionTitle } from '@/components/shared/DecisionTitle';
import { Mention } from '@/components/shared/Mention';
import { Sentence } from '@/components/shared/Sentence';
import { Translated } from '@/components/shared/Translated';
import { useCloseTask } from '@/hooks/api/useCloseTask';
import type { ClosableTask } from '@/hooks/useClosableTask';
import { t } from '@/lib/i18n';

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
    <DecisionCard aria-label={t('inbox.closeTaskSuggestion.label')}>
      <DecisionHeader
        title={
          <DecisionTitle status="pending">
            {t('inbox.closeTaskSuggestion.title')}
          </DecisionTitle>
        }
      />

      <Sentence>
        <Translated
          message="inbox.closeTaskSuggestion.description"
          parts={{
            station: <Mention>{station}</Mention>,
            completed: <Mention>{completed.name}</Mention>,
          }}
        />
      </Sentence>

      <DecisionControls>
        <DecisionButton
          variant="default"
          disabled={close.isPending}
          aria-label={t('inbox.closeTaskSuggestion.label')}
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
          {close.isPending
            ? t('inbox.closeTaskSuggestion.pending')
            : t('inbox.closeTaskSuggestion.close')}
        </DecisionButton>
      </DecisionControls>
    </DecisionCard>
  );
}

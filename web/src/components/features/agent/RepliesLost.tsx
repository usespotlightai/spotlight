import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import type { RunJournals } from '@/hooks/api/useRunJournals';
import { t } from '@/lib/i18n';
import { failed } from '@/lib/query';

/** Said after a chat when what its agent wrote could not be loaded. */
export function RepliesLost({ journal }: { journal: RunJournals }) {
  if (!failed(journal) && !journal.someLost) {
    return null;
  }

  return (
    <CouldNotLoad
      what={
        failed(journal)
          ? t('pages.agentChat.repliesLoadErrorSubject')
          : t('pages.agentChat.partialLoadErrorSubject')
      }
      retrying={journal.isFetching}
      onRetry={journal.refetch}
      className="mt-6"
    />
  );
}

import { StepsWork } from '@/components/features/inbox/conversation/StepsWork';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { SkeletonLine } from '@/components/shared/skeleton/SkeletonLine';
import { useRunJournal } from '@/hooks/api/useRunJournal';
import { t } from '@/lib/i18n';
import { failed } from '@/lib/query';

type ChatCheckWorkProps = { teamId: string; chatId: string; runId: string };

/** What an agent did in a run that had nothing to tell. */
export function ChatCheckWork({ teamId, chatId, runId }: ChatCheckWorkProps) {
  const journal = useRunJournal(teamId, chatId, runId);
  const steps = journal.data?.flatMap((each) => each.steps) ?? [];

  if (failed(journal)) {
    return (
      <CouldNotLoad
        what={t('agent.chatChecks.loadErrorSubject')}
        retrying={journal.isFetching}
        onRetry={() => void journal.refetch()}
        className="items-start"
      />
    );
  }

  if (!journal.data) {
    return (
      <LoadingStatus label={t('agent.chatChecks.loading')}>
        <SkeletonLine className="w-24 text-xs" />
      </LoadingStatus>
    );
  }

  return steps.length > 0 && <StepsWork steps={steps} live={false} />;
}

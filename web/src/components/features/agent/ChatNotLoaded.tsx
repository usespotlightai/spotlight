import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { NotFound } from '@/components/shared/NotFound';
import { THREAD_COLUMN } from '@/components/shared/thread-column';
import {
  type BreadcrumbSegment,
  Breadcrumbs,
} from '@/components/shell/layout/Breadcrumbs';
import { PageHeader } from '@/components/shell/layout/PageHeader';
import { notFound } from '@/lib/error';
import { t } from '@/lib/i18n';

type ChatNotLoadedProps = {
  error: unknown;
  teamAt: string;
  trail: readonly BreadcrumbSegment[];
  retrying: boolean;
  onRetry: () => void;
};

/** A page for a chat that is not there, or that could not be loaded. */
export function ChatNotLoaded({
  error,
  teamAt,
  trail,
  retrying,
  onRetry,
}: ChatNotLoadedProps) {
  if (notFound(error)) {
    return <ChatNotFound teamAt={teamAt} />;
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader title={<Breadcrumbs segments={trail} />} />

      <div className={THREAD_COLUMN}>
        <CouldNotLoad
          what={t('pages.agentChat.loadErrorSubject')}
          retrying={retrying}
          onRetry={onRetry}
          className="py-16 [@media(max-height:520px)]:py-4"
        />
      </div>
    </div>
  );
}

export function ChatNotFound({ teamAt }: { teamAt: string }) {
  return (
    <NotFound title={t('pages.agentChat.notFoundTitle')} to={teamAt}>
      {t('pages.agentChat.notFoundDescription')}
    </NotFound>
  );
}

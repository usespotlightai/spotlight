import { useParams } from 'react-router';

import { InboxEmpty } from '@/components/features/inbox/InboxEmpty';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { PageNotice } from '@/components/shared/PageNotice';
import { useInbox } from '@/hooks/api/useInbox';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { failed } from '@/lib/query';

export function InboxIndex() {
  const { slug } = useParams();
  const inbox = useInbox(slug);

  if (!nonEmpty(slug)) {
    return null;
  }

  return (
    <PageNotice>
      {failed(inbox) ? (
        <CouldNotLoad
          what={t('pages.inboxIndex.loadErrorSubject')}
          retrying={inbox.isFetching}
          onRetry={() => void inbox.refetch()}
        />
      ) : inbox.data?.length === 0 ? (
        <InboxEmpty slug={slug} />
      ) : (
        <p className="text-muted-foreground text-sm">
          {t('pages.inboxIndex.chooseItem')}
        </p>
      )}
    </PageNotice>
  );
}

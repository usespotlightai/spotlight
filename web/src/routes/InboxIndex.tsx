import { useParams } from 'react-router';

import { InboxEmpty } from '@/components/features/inbox/InboxEmpty';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { PageNotice } from '@/components/shared/PageNotice';
import { useInbox } from '@/hooks/api/useInbox';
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
          what="The inbox"
          retrying={inbox.isFetching}
          onRetry={() => void inbox.refetch()}
        />
      ) : inbox.data?.length === 0 ? (
        <InboxEmpty slug={slug} />
      ) : (
        <p className="text-muted-foreground text-sm">
          Choose an item in the list to open it. Tasks and chats show what they
          wait on. Requests ask for your answer or decision. Notices tell you
          about your team’s work.
        </p>
      )}
    </PageNotice>
  );
}

import type { ReactElement } from 'react';

import { StationAlert } from '@/components/features/inbox/alerts/StationAlert';
import { InboxDetailLayout } from '@/components/features/inbox/InboxDetailLayout';
import { MemoryThread } from '@/components/features/inbox/memories/MemoryThread';
import { TaskProposalThread } from '@/components/features/inbox/proposals/TaskProposalThread';
import type { BreadcrumbSegment } from '@/components/shell/layout/Breadcrumbs';
import type { InboxItem, InboxPart } from '@/lib/inbox';
import { SettledPartContext } from '@/lib/settled-part';

type InboxRequestPageProps = {
  slug: string;
  item: InboxItem;
  inboxRequest: InboxPart & { readonly about: string };
  trail: readonly BreadcrumbSegment[];
};

export function InboxRequestPage({
  slug,
  item,
  inboxRequest,
  trail,
}: InboxRequestPageProps): ReactElement | null {
  return (
    <SettledPartContext value={!inboxRequest.open}>
      <RequestBody
        slug={slug}
        item={item}
        inboxRequest={inboxRequest}
        trail={trail}
      />
    </SettledPartContext>
  );
}

function RequestBody({
  slug,
  item,
  inboxRequest,
  trail,
}: InboxRequestPageProps): ReactElement | null {
  switch (inboxRequest.form) {
    case 'memories':
      return (
        <MemoryThread
          slug={slug}
          teamId={item.teamId}
          taskId={item.taskId}
          runId={inboxRequest.about}
          runTitle={item.title}
          trail={trail}
        />
      );
    case 'alert':
      return (
        <InboxDetailLayout trail={trail} heading={false}>
          <StationAlert
            standalone
            slug={slug}
            teamId={item.teamId}
            alertId={inboxRequest.about}
          />
        </InboxDetailLayout>
      );
    case 'task-proposals':
      return (
        <TaskProposalThread
          slug={slug}
          teamId={item.teamId}
          taskId={item.taskId}
          runId={inboxRequest.about}
          trail={trail}
        />
      );
    case null:
      return null;
  }
}

import { useParams } from 'react-router';

import { InboxDetailLayout } from '@/components/features/inbox/InboxDetailLayout';
import { InboxGone } from '@/components/features/inbox/InboxGone';
import { NoticeCard } from '@/components/features/inbox/notices/NoticeCard';
import { NoticeSkeleton } from '@/components/features/inbox/notices/NoticeSkeleton';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { PageNotice } from '@/components/shared/PageNotice';
import {
  type BreadcrumbSegment,
  Breadcrumbs,
} from '@/components/shell/layout/Breadcrumbs';
import { useInboxNotice } from '@/hooks/api/useInbox';
import { useWorkspace } from '@/hooks/api/useWorkspace';
import { useResolveNoticeOnLeaving } from '@/hooks/useResolveNoticeOnLeaving';
import { notFound } from '@/lib/error';
import { t } from '@/lib/i18n';
import { inboxPath } from '@/lib/inbox';
import { nonEmpty } from '@/lib/non-empty';
import { failed, loading } from '@/lib/query';
import { teamPath } from '@/lib/team';
import { TrailContext, useTrail } from '@/lib/trail';

export function InboxNotice() {
  const { slug, noticeId } = useParams();
  const found = useInboxNotice(slug, noticeId);
  const notice = found.data;
  const { data: workspace } = useWorkspace(slug);
  useResolveNoticeOnLeaving(slug, noticeId, notice);

  const team = workspace?.teams.find(
    (candidate) => candidate.id === notice?.teamId,
  );

  const base: BreadcrumbSegment[] = [
    ...(team && nonEmpty(slug)
      ? [{ label: team.name, avatar: team.name, to: teamPath(slug, team.id) }]
      : []),
    ...(notice ? [{ label: notice.headline }] : []),
  ];
  const { trail, forward } = useTrail(base);

  if (loading(found)) {
    return <NoticeSkeleton />;
  }

  if (failed(found) && !notFound(found.error)) {
    return (
      <PageNotice
        title={
          <Breadcrumbs
            segments={[
              {
                label: t('pages.inboxNotice.inbox'),
                to: inboxPath(slug ?? ''),
              },
            ]}
          />
        }
      >
        <CouldNotLoad
          what={t('pages.inboxNotice.loadErrorSubject')}
          retrying={found.isFetching}
          onRetry={() => void found.refetch()}
        />
      </PageNotice>
    );
  }

  if (!notice || !nonEmpty(slug)) {
    return <InboxGone />;
  }

  return (
    <TrailContext value={forward}>
      <InboxDetailLayout trail={trail} heading={false}>
        <NoticeCard slug={slug} notice={notice} />
      </InboxDetailLayout>
    </TrailContext>
  );
}

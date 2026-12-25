import { InboxIcon } from 'lucide-react';

import { CreateTaskLink } from '@/components/features/team/CreateTaskLink';
import { EmptyState } from '@/components/shared/EmptyState';
import { useWorkspace } from '@/hooks/api/useWorkspace';
import { t } from '@/lib/i18n';

export function InboxEmpty({ slug }: { slug: string }) {
  const { data: workspace } = useWorkspace(slug);

  return (
    <EmptyState
      icon={InboxIcon}
      title={t('inbox.inboxEmpty.inboxEmpty')}
      action={<CreateTaskLink slug={slug} teamId={workspace?.teams[0]?.id} />}
    >
      {t('inbox.inboxEmpty.questionsFromStationsShowUp')}
    </EmptyState>
  );
}

import { Inbox } from 'lucide-react';

import { Tag } from '@/components/shared/Tag';
import { t } from '@/lib/i18n';

export function WaitingForYouPill() {
  return (
    <Tag lead={<Inbox className="size-3.5 shrink-0" aria-hidden />}>
      {t('shared.waitingForYouPill.waitingForYou')}
    </Tag>
  );
}

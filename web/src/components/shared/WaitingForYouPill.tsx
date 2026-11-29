import { Inbox } from 'lucide-react';

import { Tag } from '@/components/shared/Tag';

export function WaitingForYouPill() {
  return (
    <Tag lead={<Inbox className="size-3.5 shrink-0" aria-hidden />}>
      Waiting for you
    </Tag>
  );
}

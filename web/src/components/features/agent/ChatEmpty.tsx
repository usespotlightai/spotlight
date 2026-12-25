import { MousePointer2 } from 'lucide-react';

import { EmptyState } from '@/components/shared/EmptyState';
import { t } from '@/lib/i18n';

export function ChatEmpty() {
  return (
    <EmptyState
      icon={MousePointer2}
      title={t('agent.chatEmpty.noMessagesYet')}
      className="flex-1 justify-center self-center py-16 [@media(max-height:520px)]:py-4"
    >
      {t('agent.chatEmpty.sayWhatYouWantTo')}
    </EmptyState>
  );
}

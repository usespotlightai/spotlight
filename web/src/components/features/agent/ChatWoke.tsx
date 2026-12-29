import { AlarmClock } from 'lucide-react';

import { t } from '@/lib/i18n';

/** Why an agent started by itself. */
export function ChatWoke({ subject }: { subject: string }) {
  return (
    <p className="flex items-center gap-1.5 text-muted-foreground text-xs">
      <AlarmClock aria-hidden className="size-3 shrink-0" />
      <span className="min-w-0 [overflow-wrap:anywhere]">
        {t('agent.chatWoke.wokeUp', { subject })}
      </span>
    </p>
  );
}

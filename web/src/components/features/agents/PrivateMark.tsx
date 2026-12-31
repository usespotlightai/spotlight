import { Lock } from 'lucide-react';

import { t } from '@/lib/i18n';

/** Says beside its title that only its person reads a chat. */
export function PrivateMark() {
  return (
    <span
      role="img"
      aria-label={t('agents.agentPage.private')}
      title={t('agents.agentPage.private')}
      className="shrink-0 text-muted-foreground @md/pane:-ml-1"
    >
      <Lock aria-hidden className="size-3.5" />
    </span>
  );
}

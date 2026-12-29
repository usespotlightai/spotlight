import { AGENT_COLUMNS } from '@/components/features/agents/columns';
import { t } from '@/lib/i18n';
import { cn } from '@/lib/utils';

export function AgentColumns() {
  return (
    <div
      aria-hidden
      className={cn(
        'hidden h-8 items-center gap-3 px-3 text-muted-foreground text-xs @2xl/pane:grid',
        AGENT_COLUMNS,
      )}
    >
      <span>{t('agents.agentsPage.name')}</span>
      <span>{t('agents.agentsPage.role')}</span>
      <span>{t('agents.agentsPage.status')}</span>
      <span>{t('agents.agentsPage.team')}</span>
    </div>
  );
}

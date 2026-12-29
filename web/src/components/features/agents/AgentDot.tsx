import { t } from '@/lib/i18n';
import { needsViewer, type TeamAgent } from '@/lib/team-agent';
import { cn } from '@/lib/utils';

/** Beside the name of an agent that needs the viewer or has something new to read. */
export function AgentDot({ agent }: { agent: TeamAgent }) {
  const needs = needsViewer(agent);
  const unread = agent.unread === true;

  return (
    (needs || unread) && (
      <>
        {unread && <span className="sr-only">{t('agents.mood.unread')}</span>}
        <span
          aria-hidden
          className={cn(
            'size-1.5 shrink-0 rounded-full',
            agent.mood === 'stuck' ? 'bg-destructive' : 'bg-primary',
          )}
        />
      </>
    )
  );
}

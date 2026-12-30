import { AgentComposer } from '@/components/features/agents/AgentComposer';
import { ComposerFooter } from '@/components/shared/ComposerFooter';
import { THREAD_COLUMN } from '@/components/shared/thread-column';
import { useStartThread } from '@/hooks/api/useStartThread';
import { t } from '@/lib/i18n';
import type { TeamAgent } from '@/lib/team-agent';
import { cn } from '@/lib/utils';

type AgentNewThreadProps = {
  slug: string;
  teamId: string;
  agent: TeamAgent;
  onStarted: (threadId: string) => void;
};

/** A thread that starts by itself, with its first message. */
export function AgentNewThread({
  slug,
  teamId,
  agent,
  onStarted,
}: AgentNewThreadProps) {
  const starting = useStartThread();

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className={cn(THREAD_COLUMN, 'min-h-0 flex-1 overflow-y-auto')}>
        <p className="text-muted-foreground text-sm">
          {t('agents.newThread.description')}
        </p>
      </div>

      <ComposerFooter>
        <AgentComposer
          slug={slug}
          teamId={teamId}
          draftKey={`agent-new-thread:${agent.id}`}
          label={t('agents.newThread.message')}
          placeholder={t('agents.newThread.messagePlaceholder', {
            name: agent.name,
          })}
          focusOnOpen
          starting={starting.isPending}
          onStart={({ body, attachments }, restore) =>
            starting.mutate(
              { teamId, agentId: agent.id, body, attachments },
              {
                onSuccess: (thread) => onStarted(thread.id),
                onError: restore,
              },
            )
          }
        />
      </ComposerFooter>
    </div>
  );
}

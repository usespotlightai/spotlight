import { AgentComposer } from '@/components/features/agents/AgentComposer';
import { THREAD_GUTTER } from '@/components/shared/thread-column';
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
    <div
      className={cn(
        'mx-auto flex w-full max-w-3xl flex-col gap-3 py-3',
        THREAD_GUTTER,
      )}
    >
      <p className="text-muted-foreground text-sm">
        {t('agents.newThread.description')}
      </p>
      <div className="-mx-3">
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
      </div>
    </div>
  );
}

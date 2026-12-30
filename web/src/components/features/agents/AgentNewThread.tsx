import { useSearchParams } from 'react-router';

import { AgentComposer } from '@/components/features/agents/AgentComposer';
import { AgentPanelHeader } from '@/components/features/agents/AgentPanelHeader';
import { THREAD_GUTTER } from '@/components/shared/thread-column';
import { useStartThread } from '@/hooks/api/useStartThread';
import { STARTED_THREAD } from '@/lib/agent-view';
import { t } from '@/lib/i18n';
import type { TeamAgent } from '@/lib/team-agent';
import { cn } from '@/lib/utils';

type AgentNewThreadProps = {
  slug: string;
  teamId: string;
  agent: TeamAgent;
  backTo: string | null;
  onLeave: () => void;
};

/** A thread that starts by itself, with its first message. */
export function AgentNewThread({
  slug,
  teamId,
  agent,
  backTo,
  onLeave,
}: AgentNewThreadProps) {
  const [, setSearch] = useSearchParams();
  const starting = useStartThread();

  return (
    <>
      <AgentPanelHeader
        title={t('agents.agentAside.newThread')}
        backTo={backTo}
        onLeave={onLeave}
      />
      <div className="@container/pane flex min-h-0 flex-1 flex-col overflow-y-auto [--color-surface:var(--card)] [--surface:var(--card)]">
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
                    onSuccess: (thread) => {
                      setSearch(
                        (was) => {
                          const next = new URLSearchParams(was);
                          next.set('thread', thread.id);
                          return next;
                        },
                        {
                          replace: true,
                          state: { [STARTED_THREAD]: thread.id },
                        },
                      );
                    },
                    onError: restore,
                  },
                )
              }
            />
          </div>
        </div>
      </div>
    </>
  );
}

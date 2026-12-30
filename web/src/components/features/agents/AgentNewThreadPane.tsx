import type { ComponentProps } from 'react';
import { useSearchParams } from 'react-router';

import { AgentNewThread } from '@/components/features/agents/AgentNewThread';
import { AgentPanelHeader } from '@/components/features/agents/AgentPanelHeader';
import { STARTED_THREAD } from '@/lib/agent-view';
import { t } from '@/lib/i18n';

type AgentNewThreadPaneProps = Omit<
  ComponentProps<typeof AgentNewThread>,
  'onStarted'
> & {
  backTo: string | null;
  onLeave: () => void;
};

/** The start of a thread in the panel, which then shows that thread. */
export function AgentNewThreadPane({
  backTo,
  onLeave,
  ...props
}: AgentNewThreadPaneProps) {
  const [, setSearch] = useSearchParams();

  return (
    <>
      <AgentPanelHeader
        title={t('agents.agentAside.newThread')}
        backTo={backTo}
        onLeave={onLeave}
      />
      <div className="@container/pane flex min-h-0 flex-1 flex-col overflow-y-auto [--color-surface:var(--card)] [--surface:var(--card)]">
        <AgentNewThread
          {...props}
          onStarted={(threadId) =>
            setSearch(
              (was) => {
                const next = new URLSearchParams(was);
                next.set('thread', threadId);
                return next;
              },
              { replace: true, state: { [STARTED_THREAD]: threadId } },
            )
          }
        />
      </div>
    </>
  );
}

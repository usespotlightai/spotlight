import { QueuedForOfflineHosts } from '@/components/features/runners/QueuedForOfflineHosts';
import { HoldFix } from '@/components/features/runs/HoldFix';
import { TrailLink } from '@/components/shell/layout/TrailLink';
import { useHarnesses } from '@/hooks/api/useHarnesses';
import { useRunners } from '@/hooks/api/useRunners';
import { useWorkspace } from '@/hooks/api/useWorkspace';
import { isAdmin } from '@/lib/role';
import { stuckWordsOf } from '@/lib/run';
import {
  heldHarnessOf,
  pausedWordsOf,
  quietHostsOf,
  type RunWaiting,
} from '@/lib/run-waiting';
import { addHostPath } from '@/lib/runner';

type AgentQueuedProps = {
  slug: string;
  waiting: RunWaiting | null;
};

export function AgentQueued({ slug, waiting }: AgentQueuedProps) {
  const { data: fleet } = useRunners(slug);
  const { data: workspace } = useWorkspace(slug);
  const { data: harnesses } = useHarnesses();
  const quiet = quietHostsOf(waiting);
  const paused = pausedWordsOf(waiting);
  const held = heldHarnessOf(waiting);

  if (paused !== null) {
    return (
      <span className="text-muted-foreground">
        {paused}
        {held !== null && (
          <>
            {' '}
            <HoldFix slug={slug} held={held} />
          </>
        )}
      </span>
    );
  }

  if (quiet) {
    return <QueuedForOfflineHosts slug={slug} quiet={quiet} what="chat" />;
  }

  if (fleet?.readyToRun !== false) {
    return (
      <span className="min-w-0 text-muted-foreground">
        Queued.{' '}
        {stuckWordsOf(waiting, 'chat', harnesses) ??
          'The agent starts when a runner is free.'}
      </span>
    );
  }

  return (
    <span className="min-w-0 text-muted-foreground">
      Queued. No host serves this workspace.{' '}
      {workspace && isAdmin(workspace.role) ? (
        <TrailLink
          to={addHostPath(slug)}
          className="rounded-sm text-foreground underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          Add a host
        </TrailLink>
      ) : (
        'Ask an admin to add one.'
      )}
    </span>
  );
}

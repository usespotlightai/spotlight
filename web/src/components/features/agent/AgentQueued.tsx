import { QueuedForOfflineHosts } from '@/components/features/runners/QueuedForOfflineHosts';
import { HoldFix } from '@/components/features/runs/HoldFix';
import { PlatformPoolOff } from '@/components/features/runs/PlatformPoolOff';
import { Translated } from '@/components/shared/Translated';
import { TrailLink } from '@/components/shell/layout/TrailLink';
import { useHarnesses } from '@/hooks/api/useHarnesses';
import { useRunners } from '@/hooks/api/useRunners';
import { useWorkspace } from '@/hooks/api/useWorkspace';
import { usePlatformPool } from '@/hooks/usePlatformPool';
import { t } from '@/lib/i18n';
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
  const platformPool = usePlatformPool(slug);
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

  const needsPool = waiting
    ? waiting.reason === 'platform-pool-disabled'
    : fleet?.readyToRun === false && !fleet.platformPoolOn;

  if (platformPool && needsPool) {
    return (
      <span className="min-w-0 text-muted-foreground">
        {t('agent.agentQueued.queuedOnly')}{' '}
        <PlatformPoolOff slug={slug} platformPool={platformPool} />
      </span>
    );
  }

  if (fleet?.readyToRun !== false) {
    return (
      <span className="min-w-0 text-muted-foreground">
        {t('agent.agentQueued.queued', {
          why:
            stuckWordsOf(waiting, 'chat', harnesses) ??
            t('agent.agentQueued.startsWhenRunnerFree'),
        })}
      </span>
    );
  }

  return (
    <span className="min-w-0 text-muted-foreground">
      {workspace && isAdmin(workspace.role) ? (
        <Translated
          message="agent.agentQueued.noHostForAdmin"
          parts={{
            host: (
              <TrailLink
                to={addHostPath(slug)}
                className="rounded-sm text-foreground underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
              />
            ),
          }}
        />
      ) : (
        t('agent.agentQueued.noHostForMember')
      )}
    </span>
  );
}

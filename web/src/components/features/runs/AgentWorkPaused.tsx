import { useUsageLimits } from '@/hooks/api/useUsageLimits';
import { pausedWordsOf } from '@/lib/usage-limit';

type AgentWorkPausedProps = {
  slug: string;
};

// Says once, for the whole workspace, that a harness account's usage limit holds all agent work until it resets. Each task only says it waits.
export function AgentWorkPaused({ slug }: AgentWorkPausedProps) {
  const { data: limits } = useUsageLimits(slug);

  if (!limits || limits.length === 0) {
    return null;
  }

  return (
    <div
      role="status"
      aria-label="Agent work is paused"
      className="mb-2 flex flex-col gap-0.5 rounded-lg border-[0.5px] border-border bg-surface px-3 py-2 text-sm"
    >
      {limits.map((limit) => (
        <p key={limit.harness} title={limit.message}>
          {pausedWordsOf(limit)}
        </p>
      ))}
    </div>
  );
}

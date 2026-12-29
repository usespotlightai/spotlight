import type { ReactNode } from 'react';

import { AgentQueued } from '@/components/features/agent/AgentQueued';
import { HarnessLogo } from '@/components/features/stations/HarnessLogo';
import { useElapsed } from '@/hooks/useElapsed';
import type { AgentPhase } from '@/lib/chat';
import { t } from '@/lib/i18n';
import { doingOf } from '@/lib/journal-step';
import type { Progress } from '@/lib/run';
import type { RunWaiting } from '@/lib/run-waiting';
import { cn } from '@/lib/utils';

type AgentWorkingProps = {
  slug: string;
  harness: string;
  progress: Progress;
  // Why the chat's queued run waits, as the control plane last saw it.
  waiting: RunWaiting | null;
  phase: AgentPhase;
  // Shown in place of the logo of the harness.
  lead?: ReactNode;
  // Said until the run tells what it does.
  unsaid?: string;
};

const SHOWN_AFTER_MS = 5_000;

const ticking = (ms: number): string => {
  const seconds = Math.floor(ms / 1_000);
  const minutes = Math.floor(seconds / 60);

  return minutes > 0
    ? t('common.duration.minutesSeconds', { minutes, seconds: seconds % 60 })
    : t('common.duration.seconds', { seconds });
};

const doing = (phase: AgentPhase, unsaid: string): string => {
  if (phase.kind === 'step') {
    return t('agent.agentWorking.step', { doing: doingOf(phase.step) });
  }

  return phase.kind === 'preparing'
    ? t('agent.agentWorking.preparing')
    : unsaid;
};

function AgentDoing({ phase, unsaid }: { phase: AgentPhase; unsaid: string }) {
  const elapsed = useElapsed(phase.key, phase.since);

  return (
    <>
      <span className="min-w-0 truncate step-shine">
        {doing(phase, unsaid)}
      </span>
      {elapsed >= SHOWN_AFTER_MS && (
        <span className="shrink-0 text-muted-foreground tabular-nums">
          {ticking(elapsed)}
        </span>
      )}
    </>
  );
}

export function AgentWorking({
  slug,
  harness,
  progress,
  waiting,
  phase,
  lead,
  unsaid = t('agent.agentWorking.working'),
}: AgentWorkingProps) {
  return (
    <div
      className={cn(
        'flex items-center text-xs leading-6',
        lead === undefined ? 'gap-1.5 px-1' : 'gap-2',
      )}
    >
      {lead ?? (
        <span className="flex size-6 shrink-0 items-center justify-center">
          <HarnessLogo harness={harness} />
        </span>
      )}
      {progress === 'queued' ? (
        <AgentQueued slug={slug} waiting={waiting} />
      ) : progress === 'stopping' ? (
        <span className="animate-pulse text-muted-foreground">
          {t('agent.agentWorking.stopping')}
        </span>
      ) : (
        <AgentDoing phase={phase} unsaid={unsaid} />
      )}
    </div>
  );
}

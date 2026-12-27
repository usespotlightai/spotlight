import { CirclePlay, CircleX, Repeat, Timer } from 'lucide-react';

import { AsideList } from '@/components/features/agents/AsideList';
import { RowActions } from '@/components/shared/RowActions';
import { useRoutines } from '@/hooks/api/useRoutines';
import {
  useCancelRoutine,
  useResumeRoutine,
} from '@/hooks/api/useRoutineWrites';
import { whenOf } from '@/lib/agent-plan';
import { t } from '@/lib/i18n';
import { timeZone } from '@/lib/time-zone';

/** What an agent does later by itself, with a way to stop it. */
export function AgentPlans({ agentId }: { agentId: string }) {
  const routines = useRoutines(agentId, true);
  const cancel = useCancelRoutine();
  const resume = useResumeRoutine();
  const pending = cancel.isPending || resume.isPending;
  const plans = (routines.data ?? []).filter(
    (plan) => plan.state !== 'finished',
  );

  return (
    <AsideList
      title={t('agents.agentAside.next')}
      what={t('agents.agentAside.plansLoadErrorSubject')}
      query={routines}
      empty={t('agents.agentAside.noPlans')}
    >
      {plans.map((plan) => {
        const Icon = plan.at === null ? Repeat : Timer;
        const paused = plan.state === 'paused';
        const ref = { agentId, routineId: plan.id };
        // Terraform would bring it back.
        const cancels = plan.by.kind !== 'terraform';

        return (
          <li key={plan.id} className="flex gap-2 py-1 text-muted-foreground">
            <Icon aria-hidden className="mt-[3px] size-3.5 shrink-0" />
            <div className="flex min-w-0 flex-1 flex-col" title={plan.title}>
              <span className="text-sm">{plan.title}</span>
              <span className="text-xs">
                {paused ? t('agents.plan.paused') : whenOf(plan, timeZone())}
              </span>
            </div>
            {(paused || cancels) && (
              <RowActions
                label={t('agents.plan.options', { title: plan.title })}
                disabled={pending}
                actions={[
                  ...(paused
                    ? [
                        {
                          label: t('agents.plan.resume'),
                          icon: CirclePlay,
                          onSelect: () => resume.mutate(ref),
                        },
                      ]
                    : []),
                  ...(cancels
                    ? [
                        {
                          label: t('agents.plan.cancel'),
                          icon: CircleX,
                          onSelect: () => cancel.mutate(ref),
                        },
                      ]
                    : []),
                ]}
              />
            )}
          </li>
        );
      })}
    </AsideList>
  );
}

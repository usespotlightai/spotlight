import { Crosshair } from 'lucide-react';

import { GoalDecision } from '@/components/features/agents/GoalDecision';
import { TrailLink } from '@/components/shell/layout/TrailLink';
import { panelSearch } from '@/lib/agent-view';
import type { GoalResponseDto } from '@/lib/api';
import { goalStatusOf } from '@/lib/goal';
import { t } from '@/lib/i18n';

type GoalCardProps = {
  teamId: string;
  goal: GoalResponseDto;
  // The agent that owns it.
  name: string;
  // The thread it is shown in, if any.
  threadId?: string;
};

/** A goal where its agent proposed it. */
export function GoalCard({ teamId, goal, name, threadId }: GoalCardProps) {
  const to = { search: panelSearch({ thread: threadId, goal: goal.id }) };

  if (goal.state === 'proposed') {
    return (
      <GoalDecision teamId={teamId} goal={goal} name={name}>
        <TrailLink
          to={to}
          className="w-fit rounded-sm text-muted-foreground text-sm underline underline-offset-2 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          {t('agents.goalCard.readPlan')}
        </TrailLink>
      </GoalDecision>
    );
  }

  return (
    <TrailLink
      to={to}
      className="flex items-center gap-2 rounded-xl border border-border bg-card px-3.5 py-2.5 text-sm shadow-xs outline-none transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Crosshair aria-hidden className="size-4 shrink-0 text-primary" />
      <span className="min-w-0 flex-1 truncate text-foreground">
        {goal.title}
      </span>
      <span className="shrink-0 text-muted-foreground text-xs">
        {goalStatusOf(goal)}
      </span>
    </TrailLink>
  );
}

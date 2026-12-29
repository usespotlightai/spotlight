import { GoalDecision } from '@/components/features/agents/GoalDecision';
import { GoalTasks } from '@/components/features/agents/GoalTasks';
import { MarkdownEditor } from '@/components/shared/form/MarkdownEditor';
import { PaneSection } from '@/components/shared/PaneSection';
import { ScrollArea } from '@/components/ui/scroll-area';
import { useLines } from '@/hooks/api/useLines';
import type { GoalResponseDto } from '@/lib/api';
import { awaitsDecision, goalStatusOf, lineNamesOf } from '@/lib/goal';
import { t } from '@/lib/i18n';
import { spentOn } from '@/lib/inbox';
import { nonEmpty } from '@/lib/non-empty';

type GoalBodyProps = {
  slug: string;
  teamId: string;
  goal: GoalResponseDto;
  // The agent that owns it.
  name: string;
};

function Written({ title, text }: { title: string; text: string }) {
  return (
    <PaneSection title={title}>
      <MarkdownEditor
        key={text}
        readOnly
        initialValue={text}
        placeholder=""
        ariaLabel={title}
        className="border-none bg-transparent p-0 text-sm"
      />
    </PaneSection>
  );
}

/** What a goal is, how far it is, and what a person must decide on it. */
export function GoalBody({ slug, teamId, goal, name }: GoalBodyProps) {
  const started = goal.approvedById !== null;
  const { data: lines } = useLines(teamId);

  return (
    <ScrollArea
      className="min-h-0 flex-1"
      contentClassName="flex flex-col gap-6 px-5 pt-2 pb-6"
    >
      {awaitsDecision(goal) ? (
        <GoalDecision teamId={teamId} goal={goal} name={name} titled />
      ) : (
        <p className="m-0 text-muted-foreground text-sm">
          {goalStatusOf(goal)}
        </p>
      )}

      {nonEmpty(goal.report) && (
        <Written title={t('agents.goalPane.report')} text={goal.report} />
      )}

      {goal.state !== 'proposed' && (
        <Written title={t('agents.goal.doneWhen')} text={goal.terms.doneWhen} />
      )}

      {started && (
        <PaneSection title={t('agents.goalPane.tasks')}>
          {goal.tasks.length === 0 ? (
            <p className="m-0 text-muted-foreground text-sm">
              {t('agents.goalPane.noTasks')}
            </p>
          ) : (
            <GoalTasks slug={slug} teamId={teamId} tasks={goal.tasks} />
          )}
        </PaneSection>
      )}

      {started && (
        <PaneSection title={t('agents.goal.lines')}>
          <p className="m-0 text-foreground text-sm">
            {lines ? lineNamesOf(goal.terms, lines) : '\u00A0'}
          </p>
        </PaneSection>
      )}

      {started && (
        <PaneSection title={t('agents.goalPane.spending')}>
          <p className="m-0 text-foreground text-sm">
            {t('agents.goalPane.spent', {
              spent: spentOn(goal.spentDollars),
              budget: goal.terms.budgetDollars,
            })}
          </p>
          {goal.unpricedRuns > 0 && (
            <p className="m-0 text-muted-foreground text-xs">
              {t('agents.goalPane.unpriced', { count: goal.unpricedRuns })}
            </p>
          )}
        </PaneSection>
      )}

      <Written title={t('agents.goalPane.plan')} text={goal.plan} />
    </ScrollArea>
  );
}

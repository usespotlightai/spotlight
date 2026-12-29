import type {
  GoalResponseDto,
  GoalTermsResponseDto,
  LineResponseDto,
} from '@/lib/api';
import { t } from '@/lib/i18n';

/** Whether a person must decide: on the goal, or on other terms for it. */
export const awaitsDecision = ({
  state,
  wantedTerms,
}: Pick<GoalResponseDto, 'state' | 'wantedTerms'>): boolean =>
  state === 'proposed' || wantedTerms !== null;

export const goalStatusOf = (goal: GoalResponseDto): string => {
  if (awaitsDecision(goal)) {
    return t('agents.goal.waiting');
  }

  if (goal.state !== 'active') {
    return {
      proposed: t('agents.goal.waiting'),
      achieved: t('agents.goal.achieved'),
      stopped: t('agents.goal.stopped'),
      dismissed: t('agents.goal.dismissed'),
    }[goal.state];
  }

  const done = goal.tasks.filter((task) => task.finished).length;

  return goal.tasks.length === 0
    ? t('agents.goal.active')
    : t('agents.goal.progress', { done, count: goal.tasks.length });
};

/** The parts of the terms that an agent asks to change. */
export const changedTerms = (
  now: GoalTermsResponseDto,
  wanted: GoalTermsResponseDto,
): { doneWhen: boolean; lines: boolean; budget: boolean } => ({
  doneWhen: now.doneWhen !== wanted.doneWhen,
  lines: now.lineIds.toSorted().join() !== wanted.lineIds.toSorted().join(),
  budget: now.budgetDollars !== wanted.budgetDollars,
});

export const lineNamesOf = (
  { lineIds }: GoalTermsResponseDto,
  lines: readonly LineResponseDto[],
): string => {
  const ids = new Set(lineIds);

  return (
    lines
      .filter((line) => ids.has(line.id))
      .map((line) => line.name)
      .join(', ') || t('agents.goal.noLines')
  );
};

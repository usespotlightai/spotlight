import type {
  GoalResponseDto,
  GoalTaskResponseDto,
  GoalTermsResponseDto,
  LineResponseDto,
} from '@/lib/api';
import { t } from '@/lib/i18n';

/** Whether no agent works on a task of a goal any more. */
export const isTaskOver = ({ state }: GoalTaskResponseDto): boolean =>
  state === 'finished' || state === 'completed';

const awaitsMerge = ({
  state,
  openPullRequests,
}: GoalTaskResponseDto): boolean =>
  state === 'finished' && openPullRequests.length > 0;

/** What a task of a goal waits for, or that it is done. Null while it is at a station. */
export const taskStatusOf = (task: GoalTaskResponseDto): string | null => {
  if (awaitsMerge(task)) {
    return t('agents.goalTasks.awaitsMerge');
  }

  if (isTaskOver(task)) {
    return t('agents.goalTasks.done');
  }

  return task.state === 'waits' ? t('agents.goalTasks.waits') : null;
};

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

  const done = goal.tasks.filter(
    (task) => isTaskOver(task) && !awaitsMerge(task),
  ).length;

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
  const names = new Map(lines.map((line) => [line.id, line.name]));

  return lineIds
    .map((id) => names.get(id) ?? t('agents.goal.deletedLine'))
    .join(', ');
};

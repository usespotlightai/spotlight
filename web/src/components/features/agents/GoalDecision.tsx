import type { ReactNode } from 'react';

import { GoalTermsFacts } from '@/components/features/agents/GoalTermsFacts';
import { DecisionButton } from '@/components/shared/DecisionButton';
import { DecisionCard } from '@/components/shared/DecisionCard';
import { DecisionControls } from '@/components/shared/DecisionControls';
import { DecisionHeader } from '@/components/shared/DecisionHeader';
import { DecisionTitle } from '@/components/shared/DecisionTitle';
import { useDecideGoal } from '@/hooks/api/useDecideGoal';
import { useLines } from '@/hooks/api/useLines';
import type { GoalResponseDto } from '@/lib/api';
import { changedTerms } from '@/lib/goal';
import { t } from '@/lib/i18n';

type GoalDecisionProps = {
  teamId: string;
  goal: GoalResponseDto;
  // The agent that owns it.
  name: string;
  // Whether the title already shows above it.
  titled?: boolean;
  // The way to the plan, where it does not show beside this.
  children?: ReactNode;
};

/** What a person decides on a goal: whether to start it, or other terms. */
export function GoalDecision({
  teamId,
  goal,
  name,
  titled = false,
  children,
}: GoalDecisionProps) {
  const decide = useDecideGoal();
  // Nobody approves lines that they cannot see.
  const { data: lines } = useLines(teamId);
  const { wantedTerms } = goal;
  const terms = wantedTerms ?? goal.terms;
  const asksForLines =
    wantedTerms === null || changedTerms(goal.terms, wantedTerms).lines;
  const asked = wantedTerms
    ? t('agents.goalDecision.changes', { title: goal.title })
    : goal.title;
  const bare = wantedTerms
    ? t('agents.goalDecision.approveTheseChanges')
    : t('agents.goalDecision.approveThis');
  const title = titled ? bare : asked;

  return (
    <DecisionCard aria-label={title}>
      <DecisionHeader
        title={
          <DecisionTitle status="pending" wraps>
            {title}
          </DecisionTitle>
        }
      />

      <GoalTermsFacts
        teamId={teamId}
        terms={terms}
        instead={wantedTerms ? goal.terms : undefined}
      />

      <p className="m-0 text-muted-foreground text-sm">
        {wantedTerms
          ? t('agents.goalDecision.changesConsequence')
          : t('agents.goalDecision.consequence', { name })}
      </p>

      {children}

      {goal.canDecide && (
        <DecisionControls>
          <DecisionButton
            disabled={decide.isPending}
            onClick={() =>
              decide.mutate({
                teamId,
                goalId: goal.id,
                decision: { kind: wantedTerms ? 'dismiss-terms' : 'dismiss' },
              })
            }
          >
            {t('agents.goalDecision.dismiss')}
          </DecisionButton>
          <DecisionButton
            variant="default"
            disabled={decide.isPending || (asksForLines && lines === undefined)}
            onClick={() =>
              decide.mutate({
                teamId,
                goalId: goal.id,
                decision: {
                  kind: wantedTerms ? 'approve-terms' : 'approve',
                  terms,
                },
              })
            }
          >
            {wantedTerms
              ? t('agents.goalDecision.approveChanges')
              : t('agents.goalDecision.approve')}
          </DecisionButton>
        </DecisionControls>
      )}
    </DecisionCard>
  );
}

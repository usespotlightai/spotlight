import { CircleStop, Crosshair, Link2, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { useHref, useLocation } from 'react-router';

import { AgentPanelHeader } from '@/components/features/agents/AgentPanelHeader';
import { GoalBody } from '@/components/features/agents/GoalBody';
import { StopGoalDialog } from '@/components/features/agents/StopGoalDialog';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { EmptyState } from '@/components/shared/EmptyState';
import { Notice } from '@/components/shared/Notice';
import { RowActions } from '@/components/shared/RowActions';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { SkeletonLine } from '@/components/shared/skeleton/SkeletonLine';
import { useDecideGoal } from '@/hooks/api/useDecideGoal';
import { useGoal } from '@/hooks/api/useGoals';
import type { GoalResponseDto } from '@/lib/api';
import { copyLink } from '@/lib/copy-link';
import { t } from '@/lib/i18n';
import type { TeamAgent } from '@/lib/team-agent';

type GoalPaneProps = {
  slug: string;
  teamId: string;
  agent: Pick<TeamAgent, 'name'>;
  goalId: string;
  backTo: string | null;
  onLeave: () => void;
};

function GoalActions({
  teamId,
  goal,
  name,
}: {
  teamId: string;
  goal: GoalResponseDto;
  name: string;
}) {
  const href = useHref(useLocation());
  const [stopping, setStopping] = useState(false);
  const decide = useDecideGoal();
  const over = goal.state === 'achieved' || goal.state === 'stopped';

  return (
    <>
      <RowActions
        label={t('agents.goalPane.more')}
        actions={[
          {
            label: t('agents.goalPane.copyLink'),
            icon: Link2,
            onSelect: () =>
              void copyLink(new URL(href, window.location.origin).href),
          },
          ...(goal.canDecide && goal.state === 'active'
            ? [
                {
                  label: t('agents.goalPane.stop'),
                  icon: CircleStop,
                  onSelect: () => setStopping(true),
                },
              ]
            : []),
          ...(goal.canDecide && over
            ? [
                {
                  label: t('agents.goalPane.reopen'),
                  icon: RotateCcw,
                  onSelect: () =>
                    decide.mutate({
                      teamId,
                      goalId: goal.id,
                      decision: { kind: 'reopen' },
                    }),
                },
              ]
            : []),
        ]}
      />
      <StopGoalDialog
        open={stopping}
        name={name}
        pending={decide.isPending}
        onStop={() =>
          decide.mutate(
            { teamId, goalId: goal.id, decision: { kind: 'stop' } },
            { onSuccess: () => setStopping(false) },
          )
        }
        onClose={() => setStopping(false)}
      />
    </>
  );
}

/** A goal in the panel of its agent's page. */
export function GoalPane({
  slug,
  teamId,
  agent,
  goalId,
  backTo,
  onLeave,
}: GoalPaneProps) {
  const goal = useGoal(teamId, goalId);

  return (
    <>
      <AgentPanelHeader
        title={goal.data?.title ?? t('agents.goalPane.title')}
        actions={
          goal.data && (
            <GoalActions teamId={teamId} goal={goal.data} name={agent.name} />
          )
        }
        backTo={backTo}
        onLeave={onLeave}
      />

      {goal.data ? (
        <GoalBody
          slug={slug}
          teamId={teamId}
          goal={goal.data}
          name={agent.name}
        />
      ) : goal.data === null ? (
        <Notice>
          <EmptyState icon={Crosshair} title={t('agents.goalPane.notFound')}>
            {t('agents.goalPane.notFoundDescription')}
          </EmptyState>
        </Notice>
      ) : goal.isError ? (
        <Notice>
          <CouldNotLoad
            what={t('agents.goalPane.loadErrorSubject')}
            retrying={goal.isFetching}
            onRetry={() => void goal.refetch()}
          />
        </Notice>
      ) : (
        <LoadingStatus
          label={t('agents.goalPane.loading')}
          className="flex flex-col px-5 py-3"
        >
          <SkeletonLine className="w-1/2 text-sm leading-6" />
          <SkeletonLine className="w-4/5 text-sm leading-6" />
          <SkeletonLine className="w-3/5 text-sm leading-6" />
        </LoadingStatus>
      )}
    </>
  );
}

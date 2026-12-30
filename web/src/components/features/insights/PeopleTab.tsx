import { InsightsFailed } from '@/components/features/insights/InsightsFailed';
import { InsightsSection } from '@/components/features/insights/InsightsSection';
import { InsightsTile } from '@/components/features/insights/InsightsTile';
import { InsightsTiles } from '@/components/features/insights/InsightsTiles';
import { NoRunsInPeriod } from '@/components/features/insights/NoRunsInPeriod';
import { OVERVIEW_LAYOUT } from '@/components/features/insights/overview-layout';
import { PeopleSkeleton } from '@/components/features/insights/PeopleSkeleton';
import { PeopleTable } from '@/components/features/insights/PeopleTable';
import { useInsightsPeople } from '@/hooks/api/useInsightsPeople';
import { t } from '@/lib/i18n';
import {
  ADOPTION_NOTE,
  formatCount,
  formatDuration,
  formatDurationOrNone,
  formatPer,
  formatShare,
  type InsightsPeople,
  type InsightsPeriod,
  shownDeltaOf,
  tasksDrill,
} from '@/lib/insights';
import { failed, loading } from '@/lib/query';
import type { TooltipNote } from '@/lib/tooltip-note';

const adoptionNote = (adoption: InsightsPeople['adoption']): TooltipNote => ({
  body: ADOPTION_NOTE,
  rows: [
    [
      t('insights.peopleTab.changeFromPreviousPeriod'),
      shownDeltaOf(adoption.activeChange)?.shown ??
        t('insights.peopleTab.unknown'),
    ],
    [t('insights.peopleTab.last7Days'), formatCount(adoption.weeklyCount)],
    [t('insights.peopleTab.last30Days'), formatCount(adoption.monthlyCount)],
    [t('insights.peopleTab.weeklyOfMonthly'), formatShare(adoption.stickiness)],
    [
      t('insights.peopleTab.newThisPeriod'),
      formatCount(adoption.newAdopterCount),
    ],
  ],
});

type AgentAnswers = NonNullable<InsightsPeople['agentAnswers']>;

const handledNote = (
  corrected: number,
  reasons: NonNullable<AgentAnswers['reasons']>,
): TooltipNote => ({
  body: t('insights.peopleTab.handledTooltip'),
  rows: (
    [
      [t('insights.peopleTab.corrected'), corrected],
      [t('insights.peopleTab.tooLate'), reasons.tooLate],
      [t('insights.peopleTab.runFailed'), reasons.runFailed],
      [t('insights.peopleTab.saidNothing'), reasons.saidNothing],
      [t('insights.peopleTab.atCeiling'), reasons.atCeiling],
      [t('insights.peopleTab.agentPaused'), reasons.paused],
      [t('insights.peopleTab.agentDeleted'), reasons.agentGone],
      [t('insights.peopleTab.runStopped'), reasons.stopped],
      [t('insights.peopleTab.neededAPerson'), reasons.needsAPerson],
      [t('insights.peopleTab.mayNotAnswer'), reasons.mayNotAnswer],
      [t('insights.peopleTab.reasonNotKnown'), reasons.notKnown],
    ] as const
  ).flatMap(([label, count]) =>
    count > 0 ? [[label, formatCount(count)] as const] : [],
  ),
});

function AgentAnswersTile({ answers }: { answers: AgentAnswers }) {
  const { answered, passedOn, corrected, reasons } = answers;

  // An old server does not say why people got a question, and counts every one of them as passed on.
  if (!reasons) {
    return (
      <InsightsTile
        label={t('insights.peopleTab.answeredByAgents')}
        value={formatCount(answered)}
        detail={t('insights.peopleTab.agentAnswersDetail', {
          passedOn: formatCount(passedOn),
          corrected: formatCount(corrected),
        })}
        tooltip={t('insights.peopleTab.agentAnswersTooltip')}
      />
    );
  }

  return (
    <InsightsTile
      label={t('insights.peopleTab.handledByAgents')}
      value={formatShare(answers.handledShare)}
      detail={t('insights.peopleTab.handledDetail', {
        answered: formatCount(answered),
        passedOn: formatCount(passedOn),
      })}
      tooltip={handledNote(corrected, reasons)}
    />
  );
}

type PeopleTabProps = {
  slug: string;
  teamId: string;
  period: InsightsPeriod;
};

export function PeopleTab({ slug, teamId, period }: PeopleTabProps) {
  const people = useInsightsPeople(teamId, period);

  if (loading(people)) {
    return <PeopleSkeleton />;
  }

  if (failed(people) || !people.data) {
    return (
      <InsightsFailed
        what={t('insights.peopleTab.loadErrorSubject')}
        query={people}
      />
    );
  }

  const { load, loadChanges, agentAnswers, adoption } = people.data;

  if (load.tasks === 0 && adoption.activeCount === 0) {
    return (
      <NoRunsInPeriod slug={slug} teamId={teamId}>
        {t('insights.peopleTab.emptyDescription')}
      </NoRunsInPeriod>
    );
  }

  return (
    <div className={OVERVIEW_LAYOUT}>
      <InsightsSection title={t('insights.peopleTab.loadTitle')}>
        <InsightsTiles label={t('insights.peopleTab.humanLoad')}>
          <InsightsTile
            label={t('insights.peopleTab.conversationsPerTask')}
            value={formatPer(load.asksPerTask)}
            detail={t('insights.peopleTab.overTasks', {
              count: load.tasks,
              tasks: formatCount(load.tasks),
            })}
            tooltip={t('insights.peopleTab.conversationsTooltip', {
              count: load.asks,
              asks: formatCount(load.asks),
            })}
            delta={shownDeltaOf(loadChanges.asksPerTask)}
            drill={{ tab: 'traces', filter: { asked: 'true' } }}
          />
          <InsightsTile
            label={t('insights.peopleTab.timeToAnswer')}
            value={formatDurationOrNone(load.toAnswer.p50Ms)}
            detail={t('insights.peopleTab.unanswered', {
              unanswered: formatCount(load.unanswered),
            })}
            tooltip={
              load.toAnswer.p90Ms === null
                ? undefined
                : t('insights.peopleTab.slowestAnswers', {
                    duration: formatDuration(load.toAnswer.p90Ms),
                  })
            }
            delta={shownDeltaOf(loadChanges.toAnswer)}
            drill={{ tab: 'traces', filter: { asked: 'true' } }}
          />
          {/* An old server does not send it. */}
          {agentAnswers && <AgentAnswersTile answers={agentAnswers} />}
          <InsightsTile
            label={t('insights.peopleTab.sentBackRate')}
            value={formatShare(load.sentBackRate)}
            detail={t('insights.peopleTab.sentBackRuns', {
              count: load.sentBack,
              sentBack: formatCount(load.sentBack),
            })}
            delta={shownDeltaOf(loadChanges.sentBackRate)}
            drill={{ tab: 'traces', filter: { resolution: 'sent-back' } }}
          />
          <InsightsTile
            label={t('insights.peopleTab.dismissed')}
            value={formatCount(load.dismissed)}
            tooltip={t('insights.peopleTab.dismissedTooltip')}
            delta={shownDeltaOf(loadChanges.dismissed)}
            drill={tasksDrill(load.dismissedTaskIds)}
          />
        </InsightsTiles>
      </InsightsSection>

      <InsightsSection
        title={t('insights.peopleTab.adoptionTitle')}
        aside={t('insights.peopleTab.activeCount', {
          active: formatCount(adoption.activeCount),
        })}
        tooltip={adoptionNote(adoption)}
      >
        {adoption.people.length > 0 && <PeopleTable people={adoption.people} />}
      </InsightsSection>
    </div>
  );
}

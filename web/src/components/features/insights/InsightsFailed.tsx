import { MembersOnlyOrCouldNotLoad } from '@/components/features/team/MembersOnlyOrCouldNotLoad';
import { t } from '@/lib/i18n';

type InsightsFailedProps = {
  what: string;
  query: {
    error: unknown;
    isFetching: boolean;
    refetch: () => unknown;
  };
};

export function InsightsFailed({ what, query }: InsightsFailedProps) {
  return (
    <div className="flex justify-center rounded-xl border border-border py-10">
      <MembersOnlyOrCouldNotLoad
        membersOnly={t('insights.insightsFailed.onlyTeamMembersCanSee')}
        what={what}
        query={query}
      />
    </div>
  );
}

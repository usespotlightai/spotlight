import { ChartNoAxesColumn } from 'lucide-react';

import { CreateTaskLink } from '@/components/features/team/CreateTaskLink';
import { EmptyState } from '@/components/shared/EmptyState';
import { Notice } from '@/components/shared/Notice';
import { t } from '@/lib/i18n';
import type { InsightsPeriod } from '@/lib/insights';
import { rangeOf } from '@/lib/range';

type NoRunsProps = {
  slug: string;
  teamId: string;
  period: InsightsPeriod;
  children: string;
};

export function NoRuns({ slug, teamId, period, children }: NoRunsProps) {
  return (
    <Notice>
      <EmptyState
        icon={ChartNoAxesColumn}
        title={t('insights.noRuns.noRuns')}
        action={<CreateTaskLink slug={slug} teamId={teamId} />}
      >
        {t('insights.noRuns.noRunsInTheRange', {
          range: rangeOf(period).span,
          whatShowsHere: children,
        })}
      </EmptyState>
    </Notice>
  );
}

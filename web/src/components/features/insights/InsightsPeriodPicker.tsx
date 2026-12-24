import { useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router';

import { RangePicker } from '@/components/shared/RangePicker';
import { keepPickedPeriod } from '@/hooks/api/aheadInsights';
import { asPeriod, PERIOD_RANGES, paramsOf, viewOf } from '@/lib/insights';

export function InsightsPeriodPicker({ teamId }: { teamId: string }) {
  const client = useQueryClient();
  const [params, setParams] = useSearchParams();
  const view = viewOf(params);

  return (
    <RangePicker
      value={view.period}
      ranges={PERIOD_RANGES}
      onChange={(picked) => {
        const period = asPeriod(picked);

        keepPickedPeriod(client, teamId, period);
        setParams(paramsOf({ ...view, period, page: 1 }), { replace: true });
      }}
    />
  );
}

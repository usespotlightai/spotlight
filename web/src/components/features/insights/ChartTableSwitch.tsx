import { ChartNoAxesColumn, type LucideIcon, Table2 } from 'lucide-react';

import { Segmented } from '@/components/shared/Segmented';
import { t } from '@/lib/i18n';

type ChartTableSwitchProps = {
  tabled: boolean;
  onTabled: (tabled: boolean) => void;
  chartIcon?: LucideIcon;
};

export function ChartTableSwitch({
  tabled,
  onTabled,
  chartIcon = ChartNoAxesColumn,
}: ChartTableSwitchProps) {
  return (
    <Segmented
      label={t('insights.chartTableSwitch.showAs')}
      segments={[
        {
          id: 'chart',
          label: t('insights.chartTableSwitch.chart'),
          icon: chartIcon,
        },
        {
          id: 'table',
          label: t('insights.chartTableSwitch.table'),
          icon: Table2,
        },
      ]}
      value={tabled ? 'table' : 'chart'}
      onChange={(shown) => onTabled(shown === 'table')}
    />
  );
}

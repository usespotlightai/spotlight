import { TabLinks } from '@/components/shared/TabLinks';
import type { StationResponseDto } from '@/lib/api';
import { t } from '@/lib/i18n';
import { STATION_TABS, type StationTab, stationTabPath } from '@/lib/station';
import { cn } from '@/lib/utils';

type StationTabsProps = {
  slug: string;
  teamId: string;
  lineId: string;
  station: StationResponseDto;
  current: StationTab;
  className?: string;
};

export function StationTabs({
  slug,
  teamId,
  lineId,
  station,
  current,
  className,
}: StationTabsProps) {
  return (
    <TabLinks
      label={t('stations.stationTabs.station')}
      current={current}
      className={cn('-ml-2', className)}
      tabs={STATION_TABS.map((tab) => ({
        id: tab.id,
        label: tab.label,
        to: stationTabPath(slug, teamId, lineId, station.id, tab.id),
      }))}
    />
  );
}

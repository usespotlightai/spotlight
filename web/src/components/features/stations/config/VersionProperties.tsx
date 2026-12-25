import { ArrowUpRight } from 'lucide-react';

import {
  Property,
  PropertyList,
} from '@/components/features/stations/config/PropertyList';
import { TabSection } from '@/components/features/stations/TabSection';
import { SkeletonLine } from '@/components/shared/skeleton/SkeletonLine';
import { WithTooltip } from '@/components/shared/WithTooltip';
import { useStationInsights } from '@/hooks/api/useStationInsights';
import { formatDay } from '@/lib/date-format';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { failed, loading } from '@/lib/query';
import { configFingerprint } from '@/lib/station-insights';

type VersionPropertiesProps = {
  teamId: string;
  lineId: string;
  stationId: string;
};

export function VersionProperties({
  teamId,
  lineId,
  stationId,
}: VersionPropertiesProps) {
  const outcomes = useStationInsights(teamId, lineId, stationId);
  const live = configFingerprint(outcomes.data?.groups ?? []);

  return (
    <TabSection level={3} title={t('stations.versionProperties.liveConfig')}>
      <div data-slot="live-config">
        {loading(outcomes) ? (
          <PropertyList>
            <Property label={t('stations.versionProperties.since')}>
              <SkeletonLine className="w-16" />
            </Property>
          </PropertyList>
        ) : failed(outcomes) ? (
          <p className="text-muted-foreground text-sm">
            {t('stations.versionProperties.sorryTheStationsRunsCouldnt')}
          </p>
        ) : live ? (
          <PropertyList>
            <Property label={t('stations.versionProperties.since')}>
              <WithTooltip
                tooltip={t('stations.versionProperties.configFingerprint', {
                  fingerprint: live.fingerprint,
                })}
              >
                <span>
                  {nonEmpty(live.since)
                    ? formatDay(live.since)
                    : t('stations.versionProperties.noRunEndedYet')}
                </span>
              </WithTooltip>
            </Property>
            {nonEmpty(live.pullRequest) && (
              <Property label={t('stations.versionProperties.change')}>
                <a
                  href={live.pullRequest}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 hover:underline"
                >
                  {t('stations.versionProperties.pullRequest')}
                  <ArrowUpRight
                    aria-hidden
                    className="size-3.5 text-muted-foreground"
                  />
                </a>
              </Property>
            )}
          </PropertyList>
        ) : (
          <p className="text-muted-foreground text-sm">
            {t('stations.versionProperties.noRunHasUsedA')}
          </p>
        )}
      </div>
    </TabSection>
  );
}

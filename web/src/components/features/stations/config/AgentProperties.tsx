import { EffortSteps } from '@/components/features/stations/config/EffortSteps';
import {
  Property,
  PropertyList,
} from '@/components/features/stations/config/PropertyList';
import { HarnessLogo } from '@/components/features/stations/HarnessLogo';
import { TabSection } from '@/components/features/stations/TabSection';
import { useStationAgent } from '@/hooks/useStationAgent';
import type { StationResponseDto } from '@/lib/api';
import { t } from '@/lib/i18n';

export function AgentProperties({ station }: { station: StationResponseDto }) {
  const agent = useStationAgent(station);

  return (
    <TabSection level={3} title={t('stations.agentProperties.agent')}>
      {agent ? (
        <PropertyList>
          <Property
            label={t('stations.agentProperties.harness')}
            slot="station-agent"
          >
            <span className="flex items-center gap-2">
              <HarnessLogo harness={agent.harnessId} />
              {agent.harness}
            </span>
          </Property>
          <Property label={t('stations.agentProperties.model')}>
            {agent.model}
          </Property>
          {agent.effort && (
            <Property label={t('stations.agentProperties.effort')}>
              <span className="flex items-center gap-2">
                {agent.effort.name}
                <EffortSteps effort={agent.effort} />
              </span>
            </Property>
          )}
        </PropertyList>
      ) : (
        <p data-slot="station-agent" className="text-muted-foreground text-sm">
          {t('stations.agentProperties.noAgentPleasePickA')}
        </p>
      )}
    </TabSection>
  );
}

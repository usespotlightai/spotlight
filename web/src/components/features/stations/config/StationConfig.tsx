import { AlertsSection } from '@/components/features/stations/config/AlertsSection';
import { JudgeSection } from '@/components/features/stations/config/JudgeSection';
import { PromptSection } from '@/components/features/stations/config/PromptSection';
import { StationProperties } from '@/components/features/stations/config/StationProperties';
import { useStationSearchability } from '@/hooks/api/useStationSearchability';
import type { LineResponseDto, StationResponseDto } from '@/lib/api';
import { t } from '@/lib/i18n';

export const CONFIG_LAYOUT =
  'grid w-full gap-x-14 gap-y-10 pt-3 @4xl/pane:grid-cols-[minmax(0,1fr)_20rem]';

export const CONFIG_MAIN = 'flex min-w-0 flex-col gap-10';

type StationConfigProps = {
  teamId: string;
  line: LineResponseDto;
  station: StationResponseDto;
};

export function StationConfig({ teamId, line, station }: StationConfigProps) {
  const searchability = useStationSearchability(teamId, station.id);

  return (
    <section
      aria-label={t('stations.stationConfig.config')}
      className={CONFIG_LAYOUT}
    >
      <div className={CONFIG_MAIN}>
        <PromptSection stationId={station.id} prompt={station.agentPrompt} />
        <JudgeSection
          station={station}
          calibrationNote={searchability.data?.sentBackLack?.note}
          judgedBy={searchability.data?.judge.judgedBy}
        />
        {station.alerts.length > 0 && (
          <AlertsSection
            alerts={station.alerts}
            currency={station.search?.currency ?? line.search.currency}
          />
        )}
      </div>

      <StationProperties teamId={teamId} line={line} station={station} />
    </section>
  );
}

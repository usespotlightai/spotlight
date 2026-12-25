import { AuthoredText } from '@/components/features/stations/config/AuthoredText';
import { ImprovementProperties } from '@/components/features/stations/config/ImprovementProperties';
import { JudgeSection } from '@/components/features/stations/config/JudgeSection';
import { LineProperties } from '@/components/features/stations/config/LineProperties';
import { PromptSection } from '@/components/features/stations/config/PromptSection';
import { PROPERTY_GRID } from '@/components/features/stations/config/PropertyList';
import {
  CONFIG_LAYOUT,
  CONFIG_MAIN,
} from '@/components/features/stations/config/StationConfig';
import { PROPERTIES_LAYOUT } from '@/components/features/stations/config/StationProperties';
import { TabSection } from '@/components/features/stations/TabSection';
import { SkeletonLine } from '@/components/shared/skeleton/SkeletonLine';
import type { LineResponseDto, StationResponseDto } from '@/lib/api';
import { t } from '@/lib/i18n';

const PROMPT_LINES = [
  ['first', 'w-full'],
  ['second', 'w-11/12'],
  ['third', 'w-full'],
  ['fourth', 'w-3/4'],
  ['fifth', 'w-full'],
  ['sixth', 'w-1/2'],
] as const;

const GROUPS = [
  [
    t('stations.stationConfigSkeleton.liveConfig'),
    [
      [t('stations.stationConfigSkeleton.since'), 'w-14'],
      [t('stations.stationConfigSkeleton.change'), 'w-24'],
    ],
  ],
  [
    t('stations.stationConfigSkeleton.agent'),
    [
      [t('stations.stationConfigSkeleton.harness'), 'w-24'],
      [t('stations.stationConfigSkeleton.model'), 'w-16'],
      [t('stations.stationConfigSkeleton.effort'), 'w-14'],
    ],
  ],
  [
    t('stations.stationConfigSkeleton.line'),
    [
      [t('stations.stationConfigSkeleton.name'), 'w-16'],
      [t('stations.stationConfigSkeleton.repositories'), 'w-28'],
      [t('stations.stationConfigSkeleton.skills'), 'w-24'],
    ],
  ],
  [
    t('stations.stationConfigSkeleton.automaticImprovement'),
    [
      [t('stations.stationConfigSkeleton.searches'), 'w-28'],
      [t('stations.stationConfigSkeleton.budget'), 'w-20'],
    ],
  ],
] as const;

type StationConfigSkeletonProps = {
  line?: LineResponseDto;
  station?: StationResponseDto;
};

const GROUPS_BEFORE_LINE = [
  [
    t('stations.stationConfigSkeleton.liveConfig'),
    [[t('stations.stationConfigSkeleton.since'), 'w-14']],
  ],
  GROUPS[1],
] as const;

export function StationConfigSkeleton({
  line,
  station,
}: StationConfigSkeletonProps) {
  const groups = line && station ? GROUPS_BEFORE_LINE : GROUPS;

  return (
    <div className={CONFIG_LAYOUT}>
      <div className={CONFIG_MAIN}>
        {station ? (
          <PromptSection stationId={station.id} prompt={station.agentPrompt} />
        ) : (
          <TabSection title={t('stations.stationConfigSkeleton.prompt')}>
            <AuthoredText>
              <div className="text-sm leading-5">
                {PROMPT_LINES.map(([key, width]) => (
                  <SkeletonLine key={key} className={width} />
                ))}
              </div>
            </AuthoredText>
          </TabSection>
        )}
        {station ? (
          <JudgeSection station={station} />
        ) : (
          <TabSection title={t('stations.stationConfigSkeleton.judge')}>
            <dl className={PROPERTY_GRID}>
              <dt className="text-muted-foreground">
                {t('stations.stationConfigSkeleton.asks')}
              </dt>
              <dd>
                <SkeletonLine className="w-64" />
              </dd>
            </dl>
          </TabSection>
        )}
      </div>

      <div className={PROPERTIES_LAYOUT}>
        {groups.map(([title, rows]) => (
          <TabSection key={title} level={3} title={title}>
            <dl className={PROPERTY_GRID}>
              {rows.map(([label, width]) => (
                <div key={label} className="contents">
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd>
                    <SkeletonLine className={width} />
                  </dd>
                </div>
              ))}
            </dl>
          </TabSection>
        ))}
        {line && station && (
          <>
            <LineProperties
              line={line}
              skills={station.skills}
              tools={station.tools}
            />
            {station.search && (
              <ImprovementProperties policy={station.search} />
            )}
          </>
        )}
      </div>
    </div>
  );
}

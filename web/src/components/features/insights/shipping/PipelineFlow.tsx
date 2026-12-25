import { Pause, Play } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';

import { InsightsCard } from '@/components/features/insights/InsightsCard';
import { PercentilePicker } from '@/components/features/insights/shipping/PercentilePicker';
import { PipelineFlowChart } from '@/components/features/insights/shipping/PipelineFlowChart';
import { PipelineFlowLegend } from '@/components/features/insights/shipping/PipelineFlowLegend';
import { PipelineFlowTable } from '@/components/features/insights/shipping/PipelineFlowTable';
import { Segmented } from '@/components/shared/Segmented';
import { Button } from '@/components/ui/button';
import { useElementWidth } from '@/hooks/useElementWidth';
import { t } from '@/lib/i18n';
import { formatCount, formatDurationOrNone } from '@/lib/insights';
import {
  type PullRequestType,
  pullRequestTypeName,
} from '@/lib/insights-pull-requests';
import {
  DEFAULT_PERCENTILE,
  FLOW_LAYOUTS,
  type PipelineFlow as Flow,
  type FlowLayout,
  flowStages,
  type Percentile,
  PIPELINE_NOTE,
} from '@/lib/insights-shipping';

const NARROW = 640;

export function PipelineFlow({ flow }: { flow: Flow }) {
  const [percentile, setPercentile] = useState<Percentile>(DEFAULT_PERCENTILE);
  const [layout, setLayout] = useState<FlowLayout>('stations');
  const [focus, setFocus] = useState<PullRequestType | null>(null);
  const [playing, setPlaying] = useState(false);

  const stages = useMemo(
    () => flowStages(flow, layout, percentile, focus),
    [flow, layout, percentile, focus],
  );
  const worst = stages.find((stage) => stage.worst);
  const merged = focus
    ? (flow.types.find((each) => each.type === focus)?.merged ?? 0)
    : flow.merged;
  const type = focus && pullRequestTypeName(focus);
  const times = {
    count: merged,
    merged: formatCount(merged),
    percentile,
    stages: stages
      .map((stage) => `${stage.label} ${formatDurationOrNone(stage.ms)}`)
      .join(', '),
  };
  const timesSaid =
    type === null
      ? t('insights.pipelineFlow.stageTimes', times)
      : t('insights.pipelineFlow.stageTimesOfType', { ...times, type });
  const frame = useRef<HTMLDivElement>(null);
  const width = useElementWidth(frame);
  const narrow = width > 0 && width < NARROW;
  const pickers = (
    <>
      <Segmented
        label={t('insights.pipelineFlow.showCodingAs')}
        segments={FLOW_LAYOUTS}
        value={layout}
        onChange={setLayout}
      />
      <PercentilePicker value={percentile} onChange={setPercentile} />
    </>
  );

  if (narrow) {
    return (
      <div ref={frame}>
        <InsightsCard
          flat
          tableOnly
          title={t('insights.pipelineFlow.flowThroughThePipeline')}
          description={PIPELINE_NOTE}
          actions={<div className="flex items-center gap-1.5">{pickers}</div>}
        >
          <PipelineFlowTable stages={stages} />
        </InsightsCard>
      </div>
    );
  }

  return (
    <div ref={frame}>
      <InsightsCard
        flat
        title={t('insights.pipelineFlow.flowThroughThePipeline')}
        description={PIPELINE_NOTE}
        table={<PipelineFlowTable stages={stages} />}
        actions={
          <div className="flex items-center gap-1.5">
            <span className="hidden whitespace-nowrap text-muted-foreground text-xs tabular-nums @xl/pane:inline">
              {type === null
                ? t('insights.pipelineFlow.spotlightMerged', {
                    count: merged,
                    merged: formatCount(merged),
                  })
                : t('insights.pipelineFlow.spotlightMergedOfType', {
                    count: merged,
                    merged: formatCount(merged),
                    type,
                  })}
            </span>
            {pickers}
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-pressed={playing}
              onClick={() => setPlaying((was) => !was)}
            >
              {playing ? <Pause aria-hidden /> : <Play aria-hidden />}
              {playing
                ? t('insights.pipelineFlow.pause')
                : t('insights.pipelineFlow.play')}
            </Button>
          </div>
        }
      >
        <PipelineFlowChart
          stages={stages}
          shares={flow.types}
          focus={focus}
          playing={playing}
          label={
            worst === undefined
              ? timesSaid
              : `${timesSaid} ${t('insights.pipelineFlow.theSlowestStageIs', { stage: worst.label })}`
          }
        />
        <PipelineFlowLegend
          shares={flow.types}
          focus={focus}
          onFocus={setFocus}
        />
      </InsightsCard>
    </div>
  );
}

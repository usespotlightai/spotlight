import type {
  AgentConfigOutcomeResponseDto,
  ChangeMarkerResponseDto,
  HarnessResponseDto,
  InsightsAgentConfigsResponseDto,
  InsightsChangesResponseDto,
  JudgeChangeResponseDto,
  JudgeReadingResponseDto,
  SizeBoundResponseDto,
} from '@/lib/api';
import { formatHarness } from '@/lib/harness-name';
import { t } from '@/lib/i18n';
import { formatModel, formatShare } from '@/lib/insights';
import { type NestedHeading, SPREAD } from '@/lib/nested-table';
import { nonEmpty } from '@/lib/non-empty';

export type InsightsChanges = InsightsChangesResponseDto;
export type ChangeMarker = ChangeMarkerResponseDto;
export type JudgeChange = JudgeChangeResponseDto;
type JudgeReading = JudgeReadingResponseDto;
export type InsightsAgentConfigs = InsightsAgentConfigsResponseDto;
export type AgentConfigOutcome = AgentConfigOutcomeResponseDto;
export type SizeBound = SizeBoundResponseDto;
export type RunSize = SizeBound['size'];

export type AgentConfigsNarrowed = {
  readonly stationId: string | null;
  readonly size: RunSize | null;
};

export const EVERY_AGENT_CONFIG: AgentConfigsNarrowed = {
  stationId: null,
  size: null,
};

export type OutcomeMeasure = AgentConfigOutcome['frontier'][number];

export type ChangeAt = {
  readonly stationId: string;
  readonly runId: string;
  readonly firstRunAt?: string;
};

export const changeKey = (change: ChangeAt): string =>
  `${change.stationId}:${change.runId}`;

export const markerOf = (
  changes: InsightsChanges,
  at: ChangeAt,
): ChangeMarker | null =>
  changes.markers.find((each) => changeKey(each) === changeKey(at)) ?? null;

export const OUTCOME_MEASURES: readonly {
  readonly id: OutcomeMeasure;
  readonly label: string;
  readonly lowerIsBetter: boolean;
}[] = [
  {
    id: 'accepted',
    label: t('insights.insightsChanges.outcome.accepted'),
    lowerIsBetter: false,
  },
  {
    id: 'sent_back',
    label: t('insights.insightsChanges.outcome.sentBack'),
    lowerIsBetter: true,
  },
  {
    id: 'passed',
    label: t('insights.insightsChanges.outcome.passed'),
    lowerIsBetter: false,
  },
  {
    id: 'checks_passed',
    label: t('insights.insightsChanges.outcome.checksPassed'),
    lowerIsBetter: false,
  },
  {
    id: 'merged',
    label: t('insights.insightsChanges.outcome.merged'),
    lowerIsBetter: false,
  },
];

export const DEFAULT_OUTCOME: OutcomeMeasure = 'accepted';

export const outcomeLabel = (measure: OutcomeMeasure): string =>
  OUTCOME_MEASURES.find((each) => each.id === measure)?.label ?? measure;

export const lowerIsBetter = (measure: OutcomeMeasure): boolean =>
  OUTCOME_MEASURES.find((each) => each.id === measure)?.lowerIsBetter ?? false;

export const asOutcome = (raw: string): OutcomeMeasure =>
  OUTCOME_MEASURES.find((each) => each.id === raw)?.id ?? DEFAULT_OUTCOME;

const SIZES: Record<RunSize, string> = {
  small: t('insights.insightsChanges.size.small'),
  medium: t('insights.insightsChanges.size.medium'),
  large: t('insights.insightsChanges.size.large'),
};

export const RUN_SIZES: readonly RunSize[] = ['small', 'medium', 'large'];

export const formatSize = (size: RunSize): string => SIZES[size];

export const asSize = (raw: string): RunSize | null =>
  RUN_SIZES.find((each) => each === raw) ?? null;

export const sizeHintOf = (bound: SizeBound): string =>
  bound.maxLines === null || bound.maxSteps === null
    ? t('insights.insightsChanges.sizeHintLargest')
    : t('insights.insightsChanges.sizeHint', {
        lines: t('insights.insightsChanges.changedLines', {
          count: bound.maxLines,
        }),
        steps: t('insights.insightsChanges.steps', { count: bound.maxSteps }),
      });

export const agentConfigKey = (agentConfig: AgentConfigOutcome): string =>
  JSON.stringify([
    agentConfig.harness,
    agentConfig.model,
    agentConfig.effort,
    agentConfig.profileKey,
  ]);

export const formatAgentConfigWithin = (
  agentConfig: AgentConfigOutcome,
): string =>
  [
    formatModel(agentConfig.model),
    nonEmpty(agentConfig.effort)
      ? t('insights.insightsChanges.effort', {
          effort: agentConfig.effort,
        })
      : null,
    nonEmpty(agentConfig.profileKey)
      ? t('insights.insightsChanges.profile', {
          profile: agentConfig.profileKey,
        })
      : null,
  ]
    .filter(Boolean)
    .join(', ');

export const formatAgentConfig = (
  agentConfig: AgentConfigOutcome,
  harnesses: readonly HarnessResponseDto[] | undefined,
): string =>
  `${formatHarness(harnesses, agentConfig.harness)}, ${formatAgentConfigWithin(agentConfig)}`;

export type HarnessGroup = {
  readonly harness: string;
  readonly agentConfigs: readonly AgentConfigOutcome[];
};

export const harnessGroupsOf = (
  agentConfigs: readonly AgentConfigOutcome[],
): HarnessGroup[] => {
  const grouped = new Map<string, AgentConfigOutcome[]>();

  for (const agentConfig of agentConfigs) {
    grouped.set(agentConfig.harness, [
      ...(grouped.get(agentConfig.harness) ?? []),
      agentConfig,
    ]);
  }

  return [...grouped].map(([harness, each]) => ({
    harness,
    agentConfigs: each,
  }));
};

export const AGENT_CONFIG_HEADINGS: readonly NestedHeading[] = [
  {
    label: t('insights.insightsChanges.agentConfig'),
    indent: 'outer',
    size: 'minmax(12rem,2fr)',
  },
  { label: t('insights.insightsChanges.runs'), numeric: true, size: SPREAD },
  {
    label: t('insights.insightsChanges.costPerRun'),
    numeric: true,
    size: SPREAD,
  },
  ...OUTCOME_MEASURES.map((each) => ({
    label: each.label,
    numeric: true,
    size: SPREAD,
  })),
];

export type AgentConfigPoint = {
  readonly key: string;
  readonly label: string;
  readonly cost: number;
  readonly value: number;
  readonly runs: number;
  readonly frontier: boolean;
};

const DOT_AREA: readonly [number, number] = [40, 240];

export type RunsScale = {
  readonly domain: readonly [number, number];
  readonly range: readonly [number, number];
  readonly legend: readonly number[];
};

export const runsScaleOf = (points: readonly AgentConfigPoint[]): RunsScale => {
  const runs = points.map((each) => each.runs);
  const min = Math.min(...runs);
  const max = Math.max(...runs);
  const middle = Math.round((min + max) / 2);

  return {
    domain: [min, max],
    range: DOT_AREA,
    legend: [...new Set([min, middle, max])],
  };
};

export const dotRadius = (scale: RunsScale, runs: number): number => {
  const [min, max] = scale.domain;
  const [small, large] = scale.range;
  const share = max === min ? 1 : (runs - min) / (max - min);

  return Math.sqrt((small + share * (large - small)) / Math.PI);
};

export const agentConfigPoints = (
  agentConfigs: readonly AgentConfigOutcome[],
  measure: OutcomeMeasure,
  harnesses: readonly HarnessResponseDto[] | undefined,
): AgentConfigPoint[] =>
  agentConfigs.flatMap((agentConfig) => {
    const value = agentConfig.outcomes[measure];

    return !agentConfig.priced ||
      agentConfig.costPerRun === null ||
      value === null
      ? []
      : [
          {
            key: agentConfigKey(agentConfig),
            label: formatAgentConfig(agentConfig, harnesses),
            cost: agentConfig.costPerRun,
            value,
            runs: agentConfig.tally.runs,
            frontier: agentConfig.frontier.includes(measure),
          },
        ];
  });

export const frontierOf = (
  points: readonly AgentConfigPoint[],
): AgentConfigPoint[] =>
  points
    .filter((each) => each.frontier)
    .sort((a, b) => a.cost - b.cost || a.value - b.value);

export const formatOutcome = (value: number | null): string =>
  formatShare(value);

export const CHANGE_HEADINGS: readonly NestedHeading[] = [
  { label: t('insights.insightsChanges.firstRun'), indent: 'edge' },
  { label: t('insights.insightsChanges.line'), size: 'minmax(6rem,10rem)' },
  { label: t('insights.insightsChanges.station'), size: 'minmax(8rem,14rem)' },
  {
    label: t('insights.insightsChanges.whatChanged'),
    size: 'minmax(10rem,3fr)',
  },
  {
    label: t('insights.insightsChanges.runsBefore'),
    numeric: true,
    size: SPREAD,
  },
  {
    label: t('insights.insightsChanges.runsAfter'),
    numeric: true,
    size: SPREAD,
  },
];

export const CHANGES_NOTE = t('insights.insightsChanges.description');

const JUDGE_SIDES: Readonly<Record<JudgeReading['side'], string>> = {
  accepted: t('insights.insightsChanges.judgeSide.accepted'),
  'sent-back': t('insights.insightsChanges.judgeSide.sentBack'),
  discordance: t('insights.insightsChanges.judgeSide.discordance'),
};

/** One re-judging reading of a judge change, before and after, against its bar. */
export const formatJudgeReading = (reading: JudgeReading): string => {
  const side = JUDGE_SIDES[reading.side];

  if (reading.before === null && reading.after === null) {
    return t('insights.insightsChanges.judgeSideNotRead', { side });
  }

  const shown = {
    side,
    before: formatShare(reading.before),
    after: formatShare(reading.after),
    bar: formatShare(reading.bar),
  };

  return reading.atMost
    ? t('insights.insightsChanges.judgeSideAtMost', shown)
    : t('insights.insightsChanges.judgeSideAtLeast', shown);
};

export type ChangeRow =
  | {
      readonly kind: 'agent';
      readonly at: string;
      readonly marker: ChangeMarker;
    }
  | {
      readonly kind: 'judge';
      readonly at: string;
      readonly change: JudgeChange;
    };

/** Agent config changes by their first run and judge changes by their apply, latest first. */
export const changeRowsOf = (changes: InsightsChanges): readonly ChangeRow[] =>
  [
    ...changes.markers.map((marker): ChangeRow => ({
      kind: 'agent',
      at: marker.firstRunAt,
      marker,
    })),
    ...changes.judgeChanges.map((change): ChangeRow => ({
      kind: 'judge',
      at: change.appliedAt,
      change,
    })),
  ].sort((one, other) => other.at.localeCompare(one.at));

export const judgeChangeKey = (change: JudgeChange): string =>
  `${change.stationId}:judge:${change.appliedAt}`;

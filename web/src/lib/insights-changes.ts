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
  { id: 'accepted', label: 'Accepted', lowerIsBetter: false },
  { id: 'sent_back', label: 'Sent back by a person', lowerIsBetter: true },
  { id: 'passed', label: 'Passed on', lowerIsBetter: false },
  { id: 'checks_passed', label: 'Checks passed', lowerIsBetter: false },
  { id: 'merged', label: 'Merged', lowerIsBetter: false },
];

export const DEFAULT_OUTCOME: OutcomeMeasure = 'accepted';

export const outcomeLabel = (measure: OutcomeMeasure): string =>
  OUTCOME_MEASURES.find((each) => each.id === measure)?.label ?? measure;

export const lowerIsBetter = (measure: OutcomeMeasure): boolean =>
  OUTCOME_MEASURES.find((each) => each.id === measure)?.lowerIsBetter ?? false;

export const asOutcome = (raw: string): OutcomeMeasure =>
  OUTCOME_MEASURES.find((each) => each.id === raw)?.id ?? DEFAULT_OUTCOME;

const SIZES: Record<RunSize, string> = {
  small: 'Small',
  medium: 'Medium',
  large: 'Large',
};

export const RUN_SIZES: readonly RunSize[] = ['small', 'medium', 'large'];

export const formatSize = (size: RunSize): string => SIZES[size];

export const asSize = (raw: string): RunSize | null =>
  RUN_SIZES.find((each) => each === raw) ?? null;

export const sizeHintOf = (bound: SizeBound): string =>
  bound.maxLines === null || bound.maxSteps === null
    ? 'Anything bigger'
    : `Up to ${bound.maxLines} changed lines or ${bound.maxSteps} steps`;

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
    nonEmpty(agentConfig.effort) ? `${agentConfig.effort} effort` : null,
    nonEmpty(agentConfig.profileKey)
      ? `${agentConfig.profileKey} profile`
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
  { label: 'Agent config', indent: 'outer', size: 'minmax(12rem,2fr)' },
  { label: 'Runs', numeric: true, size: SPREAD },
  { label: 'Cost per run', numeric: true, size: SPREAD },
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
  { label: 'First run', indent: 'edge' },
  { label: 'Line', size: 'minmax(6rem,10rem)' },
  { label: 'Station', size: 'minmax(8rem,14rem)' },
  { label: 'What changed', size: 'minmax(10rem,3fr)' },
  { label: 'Runs before', numeric: true, size: SPREAD },
  { label: 'Runs after', numeric: true, size: SPREAD },
];

export const CHANGES_NOTE =
  'Every station config change, latest first. Open one to compare runs before and after.';

const JUDGE_SIDES: Readonly<Record<JudgeReading['side'], string>> = {
  accepted: 'Accepted succeed',
  'sent-back': 'Sent back the judge passes',
  discordance: 'A/A discordance',
};

/** One re-judging reading of a judge change, before and after, against its bar. */
export const formatJudgeReading = (reading: JudgeReading): string =>
  reading.before === null && reading.after === null
    ? `${JUDGE_SIDES[reading.side]} not read`
    : `${JUDGE_SIDES[reading.side]} ${formatShare(reading.before)} → ${formatShare(reading.after)} (${reading.atMost ? 'at most' : 'at least'} ${formatShare(reading.bar)})`;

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

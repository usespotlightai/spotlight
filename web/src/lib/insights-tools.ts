import type {
  InsightsToolsResponseDto,
  ServerReportResponseDto,
  SkillReportResponseDto,
  SkillWeekResponseDto,
  ToolDismissalsResponseDto,
  TrendRuleResponseDto,
} from '@/lib/api';
import { t } from '@/lib/i18n';
import { formatShortDuration } from '@/lib/inbox';
import { NO_SERVER_FILTER, type RunFilter } from '@/lib/insights';
import { FIGURE, type NestedHeading } from '@/lib/nested-table';

export type InsightsTools = InsightsToolsResponseDto;
export type SkillReport = SkillReportResponseDto;
export type SkillWeek = SkillWeekResponseDto;
export type ServerReport = ServerReportResponseDto;
export type ToolDismissals = ToolDismissalsResponseDto;
export type TrendRule = TrendRuleResponseDto;

export type SkillTrend = NonNullable<SkillReport['trend']>;

const TRENDS: Record<SkillTrend, string> = {
  rising: t('insights.insightsTools.trend.rising'),
  falling: t('insights.insightsTools.trend.falling'),
  flat: t('insights.insightsTools.trend.flat'),
};

export const formatTrend = (trend: SkillTrend): string => TRENDS[trend];

export const formatTrendRule = (rule: TrendRule): string =>
  t('insights.insightsTools.trendRule', {
    shiftPoints: rule.shiftPoints,
    count: rule.recentWeeks,
    minRuns: rule.minRuns,
  });

export const formatLatency = (ms: number | null): string => {
  if (ms === null) {
    return '–';
  }

  return ms >= 1_000 && ms < 10_000
    ? t('common.duration.seconds', { seconds: (ms / 1_000).toFixed(1) })
    : formatShortDuration(ms);
};

export const skillUsedFilter = (
  key: string,
  narrowed: { week?: string; stationId?: string } = {},
): RunFilter => ({ skillUsed: key, ...narrowed });

export const skillEnabledFilter = (key: string): RunFilter => ({
  skillEnabled: key,
});

export const serverFilter = (server: string): RunFilter => ({ server });

export const serverFailedFilter = (server: string): RunFilter => ({
  serverFailed: server,
});

export const failedAfterFilter = (server: string): RunFilter => ({
  failedAfter: server,
});

export const dismissedToolFilter = (dismissed: ToolDismissals): RunFilter => ({
  dismissedTool: dismissed.tool,
  dismissedServer: dismissed.server ?? NO_SERVER_FILTER,
});

export const dismissedServerFilter = (server: string): RunFilter => ({
  dismissedServer: server,
});

export const usedNothing = (tools: InsightsTools): boolean =>
  tools.skills.length === 0 &&
  tools.servers.length === 0 &&
  tools.dismissals.length === 0 &&
  tools.unused.length === 0;

export const MIN_READ_SHARE = 0.05;

export const readShareMax = (skills: readonly SkillReport[]): number =>
  Math.max(
    MIN_READ_SHARE,
    ...skills.flatMap((skill) => skill.weeks.map((week) => week.usedRate ?? 0)),
  );

const shareReadNote = (max: number): string =>
  t('insights.insightsTools.shareReadTooltip', { max: Math.round(max * 100) });

export const skillHeadings = (
  rule: TrendRule | null,
  max: number,
): readonly NestedHeading[] => [
  {
    label: t('insights.insightsTools.skill'),
    indent: 'outer',
    size: 'minmax(12rem,1fr)',
  },
  {
    label: t('insights.insightsTools.runs'),
    numeric: true,
    size: FIGURE,
    tooltip: t('insights.insightsTools.runsTooltip'),
  },
  {
    label: t('insights.insightsTools.runsGiven'),
    numeric: true,
    size: FIGURE,
    tooltip: t('insights.insightsTools.runsGivenTooltip'),
  },
  {
    label: t('insights.insightsTools.runsRead'),
    numeric: true,
    size: FIGURE,
    tooltip: t('insights.insightsTools.runsReadTooltip'),
  },
  {
    label: t('insights.insightsTools.shareRead'),
    size: 'max-content',
    tooltip: {
      title: t('insights.insightsTools.shareRead'),
      body: rule
        ? `${shareReadNote(max)} ${formatTrendRule(rule)}.`
        : shareReadNote(max),
    },
  },
];

type SkillCounts = { readonly enabled: number; readonly used: number };

export const readButNotGiven = (counts: SkillCounts): boolean =>
  counts.enabled === 0 && counts.used > 0;

export const NOT_GIVEN_NOTE = t('insights.insightsTools.notGivenTooltip');

export const UNUSED_TITLE = t('insights.insightsTools.unusedTitle');

export const SERVER_HEADINGS: readonly NestedHeading[] = [
  {
    label: t('insights.insightsTools.server'),
    indent: 'edge',
    size: 'minmax(12rem,1fr)',
  },
  { label: t('insights.insightsTools.runs'), numeric: true, size: FIGURE },
  {
    label: t('insights.insightsTools.callsPerRun'),
    numeric: true,
    size: FIGURE,
  },
  {
    label: t('insights.insightsTools.medianCall'),
    numeric: true,
    size: FIGURE,
    tooltip: t('insights.insightsTools.medianCallTooltip'),
  },
  {
    label: t('insights.insightsTools.slowestCalls'),
    numeric: true,
    size: FIGURE,
    tooltip: t('insights.insightsTools.slowestCallsTooltip'),
  },
  {
    label: t('insights.insightsTools.errorRate'),
    numeric: true,
    size: FIGURE,
    tooltip: t('insights.insightsTools.errorRateTooltip'),
  },
  {
    label: t('insights.insightsTools.failingRuns'),
    numeric: true,
    size: FIGURE,
    tooltip: t('insights.insightsTools.failingRunsTooltip'),
  },
  {
    label: t('insights.insightsTools.dismissed'),
    numeric: true,
    size: FIGURE,
    tooltip: t('insights.insightsTools.dismissedTooltip'),
  },
];

export const OTHER_TOOLS = t('insights.insightsTools.otherTools');

export const SKILLS_NOTE = t('insights.insightsTools.skillsTooltip');

export const UNUSED_SKILLS_NOTE = t(
  'insights.insightsTools.unusedSkillsTooltip',
);

export const SERVERS_NOTE = t('insights.insightsTools.serversTooltip');

export const SKILL_WEEK_BAR = 14;

export const SKILL_WEEK_GAP = 2;

export const weeksWidth = (weeks: number): number =>
  weeks * SKILL_WEEK_BAR + Math.max(weeks - 1, 0) * SKILL_WEEK_GAP;

// Which skills and servers a team's runs use.
//
//   review used by 3 of 4 runs, deploy by none  // → review first; deploy unused
import { toolInsightsFrom } from '@insights/domain/services/tool-insights';
import { LatencyHistogram } from '@shared-kernel/domain/value-objects/latency-histogram.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, orders, saying, seen } from './histories';

const day = (month: number, date: number): Date =>
  new Date(Date.UTC(2026, month, date));

const WEEKS = ['2026-09-14', '2026-09-21', '2026-09-28'] as const;

// A period of exactly those weeks, and one that starts and ends inside the outer two.
const WINDOWS = {
  'whole weeks': {
    window: { from: day(8, 14), to: day(9, 5) },
    partial: [false, false, false],
  },
  'from Wednesday to Saturday': {
    window: { from: day(8, 16), to: day(9, 3) },
    partial: [true, false, true],
  },
} as const;
const WINDOW_NAMES = ['whole weeks', 'from Wednesday to Saturday'] as const;

interface Skill {
  readonly enabled: number;
  readonly used: number;
  readonly defined: boolean;
  // How many of the runs of each week used it, and which way that went.
  readonly weeks: readonly [number, number, number];
  readonly trend: string;
  readonly there: {
    readonly enabled: number;
    readonly used: number;
    readonly weeks: readonly [number, number, number];
    readonly trend: string;
  };
}

// Of 4 runs in all, 3 of them at the first station: how many had the skill, and how many used it. The team defines
// all but the last. Each week has 8 runs, 6 of them at the station.
const SKILLS = {
  review: {
    enabled: 4,
    used: 3,
    defined: true,
    weeks: [2, 4, 6],
    trend: 'rising',
    there: { enabled: 3, used: 2, weeks: [6, 0, 0], trend: 'falling' },
  },
  plan: {
    enabled: 4,
    used: 3,
    defined: true,
    weeks: [8, 2, 2],
    trend: 'falling',
    there: { enabled: 2, used: 1, weeks: [0, 6, 6], trend: 'rising' },
  },
  deploy: {
    enabled: 2,
    used: 0,
    defined: true,
    weeks: [0, 0, 0],
    trend: 'flat',
    there: { enabled: 1, used: 0, weeks: [0, 0, 0], trend: 'flat' },
  },
  borrowed: {
    enabled: 1,
    used: 1,
    defined: false,
    weeks: [1, 0, 1],
    trend: 'flat',
    there: { enabled: 1, used: 1, weeks: [1, 1, 1], trend: 'flat' },
  },
} as const satisfies Record<string, Skill>;

const NAMES = [
  'review',
  'plan',
  'deploy',
  'borrowed',
] as const satisfies readonly (keyof typeof SKILLS)[];
const TOTAL = [0, 4] as const;

const shareOf = (part: number, whole: number): number | null =>
  whole === 0 ? null : part / whole;

// Ten calls in one bucket and ten in a slower one.
const LATENCY = Array.from({ length: 20 }, (_, index) =>
  index === 3 || index === 7 ? 10 : 0,
);
const TIMES = LatencyHistogram.of(LATENCY);

// In the order they are owed: the most dismissed first, then by tool and server.
const DISMISSALS = [
  { tool: 'merge', server: null, dismissed: 5 },
  { tool: 'close', server: null, dismissed: 1 },
  { tool: 'close', server: 'github', dismissed: 1 },
  { tool: 'close', server: 'linear', dismissed: 1 },
  { tool: 'open', server: 'github', dismissed: 1 },
] as const;

const serverOf = (server: string, failingRuns: number, runs: number) => ({
  server,
  runs,
  calls: 8,
  failedCalls: 2,
  failingRuns,
  dismissed: 1,
});

const reportOf = (server: string, failingRuns: number, runs: number) => ({
  ...serverOf(server, failingRuns, runs),
  callsPerRun: shareOf(8, runs),
  p50Ms: TIMES.percentile(50),
  p95Ms: TIMES.percentile(95),
  errorRate: 0.25,
  failingRunRate: shareOf(failingRuns, runs),
  dismissedRate: shareOf(1, runs),
});

oracleProperty({
  id: 'insights-tool-use',
  law: {
    statement:
      'Skills are listed by the runs that used them, then by name, each with its share of all runs, of each week’s and of each station’s. A skill the team defines and no run used is unused, whether or not a run had it. A station is listed for a skill only when a run there had or used it. A week that the period only partly covers says so. Servers are listed by the runs that called them, and dismissed tools by how often.',
    authority:
      "insights-tools.response.dto.ts: 'Every skill that a station enabled for a run in the period or that a run read, the most used first', 'Skills the team’s configuration defines that no run in the period read', 'Each station that enabled it for its runs or whose runs read it', 'The fraction of that week’s runs that read it; none where no run ended that week', 'Whether the week runs past either end of the period, so it counts only some of its days', 'Every MCP server a run in the period called, the busiest first', and 'Each tool whose approval a person dismissed for a run in the period, per server, the most dismissed first'.",
    limits:
      'How long servers take is read as the latency histogram reads it, and insights-skill-trends covers when a trend is one.',
  },
  owns: [
    'src/contexts/insights/domain/services/tool-insights.ts#toolInsightsFrom',
    'src/contexts/insights/domain/services/tool-insights.ts#partialWeek',
    'src/contexts/insights/domain/services/tool-insights.ts#byUseThenName',
  ],
  histories: orders(NAMES).flatMap((names) =>
    TOTAL.flatMap((runs) =>
      WINDOW_NAMES.map((window) => ({ names, runs, window })),
    ),
  ),
  label: ({ names, runs, window }) =>
    `${names.join(', ') || 'none'} of ${runs} runs, ${window}`,
  resolve: (history) => history,
  model: ({ names, runs, window }) => ({
    runs,
    skills: (['plan', 'review', 'borrowed', 'deploy'] as const)
      .filter((each) => names.includes(each))
      .map((each) => {
        const { enabled, used, defined, weeks, trend, there } = SKILLS[each];

        return {
          key: each,
          defined,
          enabled,
          used,
          usedRate: shareOf(used, runs),
          trend: runs === 0 ? null : trend,
          weeks: WEEKS.map((week, index) => ({
            week,
            runs: runs * 2,
            enabled,
            used: weeks[index],
            usedRate: shareOf(weeks[index] ?? 0, runs * 2),
            partial: WINDOWS[window].partial[index],
          })),
          stations: [
            {
              lineId: 'line_1',
              stationId: 'station_1',
              runs: runs === 0 ? 0 : 3,
              enabled: there.enabled,
              used: there.used,
              usedRate: runs === 0 ? null : there.used / 3,
              trend: runs === 0 ? null : there.trend,
            },
          ],
        };
      }),
    unused: ['deploy', 'plan', 'review'].filter(
      (each) => each === 'deploy' || !names.some((name) => name === each),
    ),
    // As many runs called the first two, so their names decide.
    servers: [
      reportOf('github', runs, runs * 2),
      reportOf('linear', runs, runs * 2),
      reportOf('slack', runs / 4, runs),
    ],
    dismissals: DISMISSALS,
  }),
  driver: noting(({ names, runs, window }, observe) => {
    const tools = toolInsightsFrom(
      {
        // Where nothing ran, nothing is counted.
        runs:
          runs === 0
            ? []
            : [
                { stationId: null, week: null, runs },
                { stationId: 'station_1', week: null, runs: 3 },
                ...WEEKS.flatMap((week) => [
                  { stationId: null, week, runs: 8 },
                  { stationId: 'station_1', week, runs: 6 },
                ]),
              ],
        stations: [
          { lineId: 'line_1', stationId: 'station_1' },
          { lineId: 'line_1', stationId: 'station_2' },
        ],
        skills: names.flatMap((key) => {
          const { enabled, used, weeks, there } = SKILLS[key];

          return [
            { key, stationId: null, week: null, enabled, used },
            {
              key,
              stationId: 'station_1',
              week: null,
              enabled: there.enabled,
              used: there.used,
            },
            ...WEEKS.flatMap((week, index) => [
              {
                key,
                stationId: null,
                week,
                enabled,
                used: weeks[index] ?? 0,
              },
              {
                key,
                stationId: 'station_1',
                week,
                enabled: there.enabled,
                used: there.weeks[index] ?? 0,
              },
            ]),
          ];
        }),
        servers: [
          { ...serverOf('slack', runs / 4, runs), latency: LATENCY },
          { ...serverOf('linear', runs, runs * 2), latency: LATENCY },
          { ...serverOf('github', runs, runs * 2), latency: LATENCY },
        ],
        dismissals: [...DISMISSALS].reverse(),
      },
      WEEKS,
      ['review', 'plan', 'deploy'],
      WINDOWS[window].window,
    );

    observe('tools', tools);
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'tools',
      'by use, then by name',
      seen(observations, 'tools'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 1 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'nothing is told',
      law: 'by use, then by name',
      history: { enumerated: 1 },
      corrupt: saying('tools', 'nothing'),
    },
  ],
});

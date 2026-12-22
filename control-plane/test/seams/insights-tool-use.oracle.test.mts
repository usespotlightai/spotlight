// Which skills and servers a team's runs use.
//
//   review used by 3 of 4 runs, deploy by none  // → review first; deploy unused
import { toolInsightsFrom } from '@insights/domain/services/tool-insights';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, orders, saying, seen } from './histories';

const WINDOW = {
  from: new Date(Date.UTC(2026, 8, 24)),
  to: new Date(Date.UTC(2026, 9, 5)),
};
// The period starts inside the first week and ends with the second.
const WEEKS = ['2026-09-21', '2026-09-28'] as const;

// Of 4 runs in all: how many had the skill, and how many used it. The team defines all but the last.
const SKILLS = {
  review: { enabled: 4, used: 3, defined: true },
  plan: { enabled: 4, used: 3, defined: true },
  deploy: { enabled: 2, used: 0, defined: true },
  borrowed: { enabled: 1, used: 1, defined: false },
} as const;

const NAMES = [
  'review',
  'plan',
  'deploy',
  'borrowed',
] as const satisfies readonly (keyof typeof SKILLS)[];
const TOTAL = [0, 4] as const;

oracleProperty({
  id: 'insights-tool-use',
  law: {
    statement:
      'Skills are listed by the runs that used them, then by name, each with its share of all runs. A skill the team defines and no run used is unused, whether or not a run had it. A station is listed for a skill only when a run there had or used it. A week that the period only partly covers says so.',
    authority:
      "insights-tools.response.dto.ts: 'Every skill that a station enabled for a run in the period or that a run read, the most used first', 'Skills the team’s configuration defines that no run in the period read', 'Each station that enabled it for its runs or whose runs read it', 'Whether the week runs past either end of the period, so it counts only some of its days', and 'Every MCP server a run in the period called, the busiest first'.",
    limits:
      'Not the trend, which insights-skill-trends covers, nor how long servers take.',
  },
  owns: [
    'src/contexts/insights/domain/services/tool-insights.ts#toolInsightsFrom',
    'src/contexts/insights/domain/services/tool-insights.ts#partialWeek',
    'src/contexts/insights/domain/services/tool-insights.ts#byUseThenName',
  ],
  histories: orders(NAMES).flatMap((names) =>
    TOTAL.map((runs) => ({ names, runs })),
  ),
  label: ({ names, runs }) => `${names.join(', ') || 'none'} of ${runs} runs`,
  resolve: (history) => history,
  model: ({ names, runs }) => ({
    skills: (['plan', 'review', 'borrowed', 'deploy'] as const)
      .filter((each) => names.includes(each))
      .map((each) => ({
        key: each,
        defined: SKILLS[each].defined,
        rate: runs === 0 ? null : SKILLS[each].used / runs,
        stations: ['station_1'],
        partial: [true, false],
      })),
    unused: ['deploy', 'plan', 'review'].filter(
      (each) => each === 'deploy' || !names.some((name) => name === each),
    ),
    servers: ['github', 'linear', 'slack'],
    failing: runs === 0 ? [null, null, null] : [0.5, 0.5, 0.25],
  }),
  driver: noting(({ names, runs }, observe) => {
    const server = (name: string, failingRuns: number, ran: number) => ({
      server: name,
      runs: ran,
      calls: 8,
      failedCalls: 2,
      latency: Array.from({ length: 20 }, () => 0),
      failingRuns,
      dismissed: 0,
    });
    const tools = toolInsightsFrom(
      {
        runs: [{ stationId: null, week: null, runs }],
        stations: [
          { lineId: 'line_1', stationId: 'station_1' },
          { lineId: 'line_1', stationId: 'station_2' },
        ],
        skills: names.flatMap((key) =>
          [null, 'station_1'].map((stationId) => ({
            key,
            stationId,
            week: null,
            enabled: SKILLS[key].enabled,
            used: SKILLS[key].used,
          })),
        ),
        // As many runs of the first two, so their names decide.
        servers: [
          server('slack', runs / 4, runs),
          server('linear', runs, runs * 2),
          server('github', runs, runs * 2),
        ].sort((one, other) => (runs === 0 ? one.calls - other.calls : 0)),
        dismissals: [],
      },
      WEEKS,
      ['review', 'plan', 'deploy'],
      WINDOW,
    );

    observe('tools', {
      skills: tools.skills.map((each) => ({
        key: each.key,
        defined: each.defined,
        rate: each.usedRate,
        stations: each.stations.map(({ stationId }) => stationId),
        partial: each.weeks.map(({ partial }) => partial),
      })),
      unused: tools.unused,
      servers: tools.servers.map((each) => each.server),
      failing: tools.servers.map((each) => each.failingRunRate),
    });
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

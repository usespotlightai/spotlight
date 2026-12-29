// How much of what merged Spotlight made, by repository and week.
//
//   2 of 3 merged by Spotlight in api, none in web  // → api first, two thirds; web, none
import { pullRequestInsightsFrom } from '@insights/domain/services/pull-request-insights';
import type { PullRequestAuthor } from '@insights/domain/services/team-pull-requests';
import { InsightsPeriod } from '@insights/domain/value-objects/insights-period.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, orders, saying, seen } from './histories';

const { current } = InsightsPeriod.of(
  '7d',
  new Date(Date.UTC(2026, 8, 30, 12)),
);
// The seven days from Thursday 24 September touch two weeks.
const WEEKS = ['2026-09-21', '2026-09-28'] as const;

const TALLIES = {
  'authored in api': { repository: 'api', week: 0, by: 'spotlight', merged: 2 },
  'reviewed in api': { repository: 'API', week: 1, by: 'reviewed', merged: 1 },
  'people in api': { repository: 'api', week: 1, by: 'people', merged: 3 },
  'bots in web': { repository: 'web', week: 0, by: 'bots', merged: 7 },
  'people in docs': { repository: 'docs', week: 1, by: 'people', merged: 1 },
} as const satisfies Record<
  string,
  { repository: string; week: 0 | 1; by: PullRequestAuthor; merged: number }
>;

const TYPES = [
  {
    type: 'fix',
    spotlight: 1,
    people: 2,
    spend: null,
    unpriced: 1,
    mixedCurrencies: false,
  },
] as const;
const DEPTH = [{ rounds: '1', spotlight: 1, people: 2 }] as const;

const NAMES = [
  'authored in api',
  'reviewed in api',
  'people in api',
  'bots in web',
  'people in docs',
] as const satisfies readonly (keyof typeof TALLIES)[];

const shareOf = (names: readonly (keyof typeof TALLIES)[]) => {
  const count = (...authors: readonly PullRequestAuthor[]) =>
    names
      .map((each) => TALLIES[each])
      .filter((each) => authors.length === 0 || authors.includes(each.by))
      .reduce((sum, each) => sum + each.merged, 0);
  const all = count();

  return {
    merged: all,
    authored: count('spotlight'),
    reviewed: count('reviewed'),
    spotlight: count('spotlight', 'reviewed'),
    people: count('people'),
    bots: count('bots'),
    rate: all === 0 ? null : count('spotlight', 'reviewed') / all,
  };
};

oracleProperty({
  id: 'insights-spotlight-shares',
  law: {
    statement:
      'Spotlight’s share counts what it authored and what it reviewed, of all that merged, bots included. The weeks and the repositories each add up to it. A repository is one whatever the case of its name, each of the team’s is listed even with nothing merged, and the one with the most merged comes first.',
    authority:
      "pull-request-insights.e2e-spec.ts: 'shows a team member how much of what merged Spotlight made'. pull-request-insights.spec.ts: 'starts each week on its Monday, UTC' and 'lists every week the period touches, oldest first'. repository-stacks.spec.ts: 'keeps one stack for each repository, whatever the case of its name'.",
    limits: 'Not how the pull requests are counted into tallies.',
  },
  owns: [
    'src/contexts/insights/domain/services/pull-request-insights.ts#pullRequestInsightsFrom',
    'src/contexts/insights/domain/services/pull-request-insights.ts#spotlightShareFrom',
    'src/contexts/insights/domain/services/pull-request-insights.ts#shareOf',
    'src/contexts/insights/domain/services/pull-request-insights.ts#weeksOf',
    'src/contexts/insights/domain/services/pull-request-insights.ts#repositoriesOf',
  ],
  histories: orders(NAMES).flatMap((names) =>
    ([2, 1] as const).map((weeks) => ({ names, weeks })),
  ),
  label: ({ names, weeks }) =>
    `${names.join(', ') || 'nothing merged'}${weeks === 1 ? '; up to the start of Monday' : ''}`,
  resolve: (history) => history,
  model: ({ names, weeks }) => {
    const touched = WEEKS.slice(0, weeks);
    const weeksOf = (among: typeof names) =>
      touched.map((week, index) => ({
        week,
        ...shareOf(among.filter((each) => TALLIES[each].week === index)),
      }));

    return {
      touched,
      comparison: {
        repositories: ['api'],
        spotlight: {
          merged: 2,
          toMerge: { p50: 5, p90: 9, count: 2 },
          reviewedToClose: { p50: 1, p90: 3, count: 1 },
          meanRounds: 1.5,
          meanComments: 2.5,
          reverted: 1,
          revertRate: 0.5,
        },
        people: {
          merged: 0,
          toMerge: { p50: null, p90: null, count: 0 },
          reviewedToClose: { p50: null, p90: null, count: 0 },
          meanRounds: null,
          meanComments: null,
          reverted: 0,
          revertRate: null,
        },
      },
      types: TYPES,
      depth: DEPTH,
      ...shareOf(names),
      weeks: weeksOf(names),
      repositories: ['api', 'docs', 'web']
        .map((repository) => {
          const here = names.filter(
            (each) => TALLIES[each].repository.toLowerCase() === repository,
          );

          return { repository, ...shareOf(here), weeks: weeksOf(here) };
        })
        // The team works in api and web, and docs is named only by what merged.
        .filter((each) => each.repository !== 'docs' || each.merged > 0)
        .sort((one, other) => other.merged - one.merged),
    };
  },
  driver: noting(({ names, weeks }, observe) => {
    const nothing = {
      merged: 0,
      toMerge: { p50: null, p90: null, count: 0 },
      reviewedToClose: { p50: null, p90: null, count: 0 },
      rounds: 0,
      comments: 0,
      reverted: 0,
    };
    const shown = pullRequestInsightsFrom(
      {
        covered: 0,
        tallies: names.map((each) => ({
          ...TALLIES[each],
          week: WEEKS[TALLIES[each].week],
        })),
        named: names.map((each) => TALLIES[each].repository),
        compared: ['api'],
        spotlight: {
          merged: 2,
          toMerge: { p50: 5, p90: 9, count: 2 },
          reviewedToClose: { p50: 1, p90: 3, count: 1 },
          rounds: 3,
          comments: 5,
          reverted: 1,
        },
        people: nothing,
        types: TYPES,
        depth: DEPTH,
      },
      ['web', 'api'],
      weeks === 2
        ? current
        : { from: current.from, to: new Date(`${WEEKS[1]}T00:00:00.000Z`) },
    );
    const { spotlightShare } = shown;
    const read = (
      share: Omit<typeof spotlightShare, 'weeks' | 'repositories'>,
    ) => ({
      merged: share.merged,
      authored: share.authored,
      reviewed: share.reviewed,
      spotlight: share.spotlight,
      people: share.people,
      bots: share.bots,
      rate: share.rate,
    });

    observe('share', {
      touched: shown.weeks,
      comparison: shown.comparison,
      types: shown.types,
      depth: shown.depth,
      ...read(spotlightShare),
      weeks: spotlightShare.weeks.map((each) => ({
        week: each.week,
        ...read(each),
      })),
      repositories: spotlightShare.repositories.map((each) => ({
        repository: each.repository,
        ...read(each),
        weeks: each.weeks.map((week) => ({ week: week.week, ...read(week) })),
      })),
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'share',
      'weeks and repositories add up',
      seen(observations, 'share'),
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
      law: 'weeks and repositories add up',
      history: { enumerated: 1 },
      corrupt: saying('share', 'nothing'),
    },
  ],
});

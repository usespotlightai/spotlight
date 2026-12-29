// Which agent configs nothing else beats on both cost and outcome.
//
//   sonnet: 1 a run, 5 of 10 accepted; opus: 3 a run, 4 of 10  // → only sonnet
import { agentConfigsFrom } from '@insights/domain/services/agent-config-comparison';
import { NO_RUNS } from '@insights/domain/services/run-tally';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, orders, saying, seen } from './histories';

// Each with ten runs or the number it says, one run of them without a price where the price says so.
const CONFIGS = {
  cheap: { runs: 10, priced: 10, cost: 10, currency: 'USD', accepted: 5 },
  'as cheap': { runs: 10, priced: 5, cost: 5, currency: 'USD', accepted: 5 },
  dear: { runs: 10, priced: 10, cost: 30, currency: 'USD', accepted: 4 },
  'good but dear': {
    runs: 10,
    priced: 10,
    cost: 30,
    currency: 'USD',
    accepted: 9,
  },
  'in euros': { runs: 10, priced: 10, cost: 1, currency: 'EUR', accepted: 10 },
  'hardly run': { runs: 2, priced: 2, cost: 1, currency: 'USD', accepted: 2 },
  'just enough': { runs: 3, priced: 3, cost: 6, currency: 'USD', accepted: 3 },
  'without a price': {
    runs: 10,
    priced: 0,
    cost: null,
    currency: null,
    accepted: 10,
  },
} as const;

type Name = keyof typeof CONFIGS;

const NAMES = [
  'cheap',
  'as cheap',
  'dear',
  'good but dear',
  'in euros',
  'hardly run',
  'just enough',
  'without a price',
] as const satisfies readonly Name[];

const costOf = (name: Name): number | null => {
  const { cost, priced } = CONFIGS[name];

  return cost === null ? null : cost / priced;
};

const rateOf = (name: Name): number =>
  CONFIGS[name].accepted / CONFIGS[name].runs;

oracleProperty({
  id: 'insights-config-comparisons',
  law: {
    statement:
      'Agent configs are compared in the currency most of them were priced in, over the cost of a priced run. The frontier holds each config with at least three runs that no other beats on both cost and outcome, ties included. They are listed with the most runs first, then by name, whatever order they are read in.',
    authority:
      "pareto.spec.ts: 'keeps each point nothing else beats on both cost and outcome', 'turns around where a lower outcome is better', and 'keeps both of two points that tie'. station-measures.spec.ts: 'measures the cost of a priced run'. insights-changes.response.dto.ts: whether it has a cost per run in the currency the comparison is drawn in.",
    limits: 'Two of the five outcomes.',
  },
  owns: [
    'src/contexts/insights/domain/services/agent-config-comparison.ts#agentConfigsFrom',
    'src/contexts/insights/domain/services/agent-config-comparison.ts#mostUsed',
    'src/contexts/insights/domain/services/pareto.ts#paretoFrontier',
  ],
  histories: orders(NAMES).filter((names) => names.length <= 4),
  label: (names) => names.join(', ') || 'none',
  resolve: (names) => names,
  model: (names) => {
    const dollars = names.filter((each) => CONFIGS[each].currency === 'USD');
    const euros = names.includes('in euros');
    // Of as many of each, the first by name.
    const currency =
      dollars.length > Number(euros) ? 'USD' : euros ? 'EUR' : null;
    const drawn = names.filter(
      (each) =>
        CONFIGS[each].currency !== null &&
        CONFIGS[each].currency === currency &&
        CONFIGS[each].runs >= 3,
    );
    const beats = (one: Name, other: Name): boolean => {
      const [cost, than] = [costOf(one) ?? 0, costOf(other) ?? 0];
      const [good, asGood] = [rateOf(one), rateOf(other)];

      return cost <= than && good >= asGood && (cost < than || good > asGood);
    };
    const best = NAMES.filter(
      (each) =>
        drawn.includes(each) && !drawn.some((other) => beats(other, each)),
    );

    return {
      currency,
      accepted: best,
      sentBack: best,
      rows: [...names]
        .sort(
          (one, other) =>
            CONFIGS[other].runs - CONFIGS[one].runs || (one < other ? -1 : 1),
        )
        .map((name) => {
          const { runs, currency: paid, accepted } = CONFIGS[name];

          return {
            harness: name,
            model: 'opus',
            effort: 'high',
            profileKey: 'default',
            runs,
            costPerRun: costOf(name),
            currency: paid,
            priced: paid !== null && paid === currency,
            accepted: accepted / runs,
            sentBack: (runs - accepted) / runs,
          };
        }),
    };
  },
  driver: noting((names, observe) => {
    const compared = agentConfigsFrom(
      names.map((name) => {
        const { runs, priced, cost, currency, accepted } = CONFIGS[name];

        return {
          harness: name,
          model: 'opus',
          effort: 'high',
          profileKey: 'default',
          withHumanActionOrPass: runs,
          counts: {
            tally: {
              ...NO_RUNS,
              runs,
              unpriced: runs - priced,
              cost: cost === null ? null : { amount: cost, currency },
              resolutions: {
                ...NO_RUNS.resolutions,
                accepted,
                sentBack: runs - accepted,
              },
            },
            measured: {
              notOther: runs,
              finished: runs,
              finishedTasks: runs,
              usageRecorded: runs,
            },
          },
        };
      }),
    );
    const onFrontier = (measure: 'accepted' | 'sent_back') =>
      NAMES.filter((name) =>
        compared.agentConfigs.some(
          (each) => each.harness === name && each.frontier.includes(measure),
        ),
      );

    observe('compared', {
      currency: compared.currency,
      accepted: onFrontier('accepted'),
      sentBack: onFrontier('sent_back'),
      rows: compared.agentConfigs.map((each) => ({
        harness: each.harness,
        model: each.model,
        effort: each.effort,
        profileKey: each.profileKey,
        runs: each.tally.runs,
        costPerRun: each.costPerRun,
        currency: each.currency,
        priced: each.priced,
        accepted: each.outcomes.accepted,
        sentBack: each.outcomes.sent_back,
      })),
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'compared',
      'what nothing else beats',
      seen(observations, 'compared'),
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
      law: 'what nothing else beats',
      history: { enumerated: 1 },
      corrupt: saying('compared', 'nothing'),
    },
  ],
});

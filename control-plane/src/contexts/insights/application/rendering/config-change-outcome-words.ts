import type { ConfigChangeOutcome } from '@insights/domain/aggregates/config-change-outcome.aggregate';
import {
  type MeasureOutcome,
  OUTCOME_WINDOW_RUNS,
} from '@insights/domain/services/change-outcome-verdicts';
import type {
  ChangeMeasure,
  ChangeVerdict,
} from '@insights/domain/value-objects/change-measure';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';

const MEASURE_LABELS: Readonly<Record<ChangeMeasure, string>> = {
  'follow-ups-per-run': 'Follow-ups per run',
  'sent-back-or-held-rate': 'Sent back or held',
  'cost-per-successful-run': 'Cost per successful run',
  'asked-a-person-rate': 'Asked a person',
  'run-time': 'Run time',
};

const VERDICT_LABELS: Readonly<Record<ChangeVerdict, string>> = {
  better: 'Better',
  worse: 'Worse',
  'no-clear-difference': 'No clear difference',
};

const signed = (value: string, raw: number): string =>
  raw > 0 ? `+${value}` : value;

const SIXTY = 60;

const lengthOf = (seconds: number): string => {
  const minutes = Math.floor(seconds / SIXTY);
  const hours = Math.floor(minutes / SIXTY);

  if (minutes === 0) {
    return `${seconds}s`;
  }
  if (hours === 0) {
    return seconds % SIXTY === 0
      ? `${minutes}m`
      : `${minutes}m ${seconds % SIXTY}s`;
  }

  return minutes % SIXTY === 0 ? `${hours}h` : `${hours}h ${minutes % SIXTY}m`;
};

const timeOf = (ms: number): string => {
  const seconds = Math.round(Math.abs(ms) / 1000);

  return ms < 0 && seconds > 0 ? `-${lengthOf(seconds)}` : lengthOf(seconds);
};

const percentOf = (value: number): string => `${Math.round(value * 100)}%`;

const amountOf = (
  outcome: MeasureOutcome,
  value: number,
  sign = false,
): string => {
  switch (outcome.measure) {
    case 'follow-ups-per-run':
      return sign ? signed(value.toFixed(2), value) : value.toFixed(2);
    case 'sent-back-or-held-rate':
    case 'asked-a-person-rate': {
      const shown = percentOf(value);
      return sign ? signed(shown, value) : shown;
    }
    case 'cost-per-successful-run': {
      const shown = `${value.toFixed(2)}${outcome.currency === null ? '' : ` ${outcome.currency}`}`;
      return sign ? signed(shown, value) : shown;
    }
    case 'run-time': {
      const shown = timeOf(value);
      return sign ? signed(shown, value) : shown;
    }
  }
};

const valueOf = (outcome: MeasureOutcome, value: number | null): string =>
  value === null ? 'Unknown' : amountOf(outcome, value);

const intervalOf = (outcome: MeasureOutcome): string =>
  outcome.difference
    ? `${amountOf(outcome, outcome.difference.low, true)} to ${amountOf(outcome, outcome.difference.high, true)}`
    : 'Not compared';

const stationOf = (name: string | null): string =>
  name === null ? 'The station' : `The ${name} station`;

export interface NamedOutcome {
  readonly outcome: ConfigChangeOutcome;
  readonly stationName: string | null;
}

const comparedRunsOf = (outcome: ConfigChangeOutcome): number =>
  Math.max(
    0,
    ...(outcome.closing?.measures ?? []).map((each) => each.runsBefore),
  );

const comparedWithOf = (outcome: ConfigChangeOutcome): string => {
  const runs = comparedRunsOf(outcome);

  return outcome.closing?.baseline === 'restored-config'
    ? `This change brings back an earlier config. Spotlight compared them with ${runs} earlier runs on that config, because too few runs on the config before it count.`
    : `Spotlight compared them with ${runs} runs on the config before it.`;
};

const countedOf = (outcome: MeasureOutcome): string =>
  [
    'A run counts only when it handed its work on, a person accepted it, sent it back or held it, or its pull request merged.',
    ...(outcome.measure === 'cost-per-successful-run'
      ? ['For cost, it must also have a known cost.']
      : []),
    ...(outcome.likeWithLike
      ? [
          'Runs before the change count only when they are the same size as runs after it.',
        ]
      : []),
  ].join(' ');

const causeWordsOf = (outcome: MeasureOutcome): string => {
  switch (outcome.uncompared) {
    case 'few-runs-before':
      return `only ${outcome.runsBefore} runs before the change count, and a comparison needs ${OUTCOME_WINDOW_RUNS}. ${countedOf(outcome)}`;
    case 'few-runs-after':
      return `only ${outcome.runsAfter} runs after the change count, and a comparison needs ${OUTCOME_WINDOW_RUNS}. ${countedOf(outcome)}`;
    case 'mixed-currencies':
      return 'the costs are in different currencies.';
    case 'no-successful-run':
      return 'no run on one side succeeded, so there is no cost per successful run.';
    case 'superseded':
      return 'a newer config change took effect before the window was full.';
    case null:
      return '';
  }
};

const uncomparedLinesOf = (
  measures: readonly MeasureOutcome[],
): readonly string[] => {
  const uncompared = measures.filter((each) => each.uncompared !== null);

  return uncompared.length === 0
    ? []
    : [
        '',
        ...uncompared.map(
          (each) =>
            `- ${MEASURE_LABELS[each.measure]} is not compared: ${causeWordsOf(each)}`,
        ),
      ];
};

const closedSectionOf = ({ outcome, stationName }: NamedOutcome): string[] => {
  const measures = outcome.closing?.measures ?? [];
  const likeWithLike = measures.some((each) => each.likeWithLike);

  return [
    `${stationOf(stationName)} ran ${outcome.collected} runs on this config. ${comparedWithOf(outcome)}`,
    '',
    '| Measure | Before | After | 95% interval of the difference | Verdict |',
    '| --- | --- | --- | --- | --- |',
    ...measures.map(
      (each) =>
        `| ${MEASURE_LABELS[each.measure]} | ${valueOf(each, each.before)} | ${valueOf(each, each.after)} | ${intervalOf(each)} | ${each.verdict === null ? 'Not compared' : VERDICT_LABELS[each.verdict]} |`,
    ),
    ...uncomparedLinesOf(measures),
    '',
    likeWithLike
      ? 'Runs are compared by size, small with small and large with large.'
      : 'Runs of all sizes are compared together.',
  ];
};

const supersededSectionOf = ({
  outcome,
  stationName,
}: NamedOutcome): string[] => [
  `${stationOf(stationName)} ran ${outcome.collected} of ${OUTCOME_WINDOW_RUNS} runs on this config before a newer config change took effect. Spotlight gives no verdict.`,
  '',
  '| Measure | Before | After |',
  '| --- | --- | --- |',
  ...(outcome.closing?.measures ?? []).map(
    (each) =>
      `| ${MEASURE_LABELS[each.measure]} | ${valueOf(each, each.before)} | ${valueOf(each, each.after)} |`,
  ),
];

const sectionOf = (named: NamedOutcome): string[] => [
  `#### ${named.stationName ?? 'Station'}`,
  '',
  ...(named.outcome.window === 'superseded'
    ? supersededSectionOf(named)
    : closedSectionOf(named)),
];

export const outcomesCommentOf = (outcomes: readonly NamedOutcome[]): string =>
  [
    '### Outcome of this config change',
    ...outcomes.flatMap((each) => ['', ...sectionOf(each)]),
    '',
    'A person decides whether to keep the change. Spotlight does not revert it.',
  ].join('\n');

const pullRequestOf = (pullRequest: PullRequestUrl | null): string => {
  const repository = pullRequest?.repository ?? null;
  const number = pullRequest?.number ?? null;

  return repository !== null && number !== null
    ? ` in ${repository.value}#${number}`
    : '';
};

export const worseHeadlineOf = (
  outcome: ConfigChangeOutcome,
  stationName: string | null,
): string =>
  `${stationOf(stationName)} got worse after its config change${pullRequestOf(outcome.pullRequest)}`;

export const worsePointsOf = (
  outcome: ConfigChangeOutcome,
): readonly string[] => [
  ...(outcome.closing?.measures ?? [])
    .filter((each) => each.verdict === 'worse')
    .map(
      (each) =>
        `${MEASURE_LABELS[each.measure]}: ${valueOf(each, each.before)} before, ${valueOf(each, each.after)} after.`,
    ),
  ...(outcome.closing?.baseline === 'restored-config'
    ? [
        `"Before" is ${comparedRunsOf(outcome)} earlier runs on the config that this change brings back.`,
      ]
    : []),
];

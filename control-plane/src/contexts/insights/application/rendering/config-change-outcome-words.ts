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
  'cost-per-accepted-run': 'Cost per accepted run',
};

const VERDICT_LABELS: Readonly<Record<ChangeVerdict, string>> = {
  better: 'Better',
  worse: 'Worse',
  'no-clear-difference': 'No clear difference',
};

const signed = (value: string, raw: number): string =>
  raw > 0 ? `+${value}` : value;

const amountOf = (
  outcome: MeasureOutcome,
  value: number,
  sign = false,
): string => {
  switch (outcome.measure) {
    case 'follow-ups-per-run':
      return sign ? signed(value.toFixed(2), value) : value.toFixed(2);
    case 'sent-back-or-held-rate': {
      const shown = `${Math.round(value * 100)}%`;
      return sign ? signed(shown, value) : shown;
    }
    case 'cost-per-accepted-run': {
      const shown = `${value.toFixed(2)}${outcome.currency === null ? '' : ` ${outcome.currency}`}`;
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

const closedSectionOf = ({ outcome, stationName }: NamedOutcome): string[] => {
  const measures = outcome.closing?.measures ?? [];
  const runsBefore = Math.max(0, ...measures.map((each) => each.runsBefore));
  const likeWithLike = measures.some((each) => each.likeWithLike);

  return [
    `${stationOf(stationName)} ran ${outcome.collected} runs on this config. Spotlight compared them with ${runsBefore} runs on the config before it.`,
    '',
    '| Measure | Before | After | 95% interval of the difference | Verdict |',
    '| --- | --- | --- | --- | --- |',
    ...measures.map(
      (each) =>
        `| ${MEASURE_LABELS[each.measure]} | ${valueOf(each, each.before)} | ${valueOf(each, each.after)} | ${intervalOf(each)} | ${each.verdict === null ? 'Not compared' : VERDICT_LABELS[each.verdict]} |`,
    ),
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
): readonly string[] =>
  (outcome.closing?.measures ?? [])
    .filter((each) => each.verdict === 'worse')
    .map(
      (each) =>
        `${MEASURE_LABELS[each.measure]}: ${valueOf(each, each.before)} before, ${valueOf(each, each.after)} after.`,
    );

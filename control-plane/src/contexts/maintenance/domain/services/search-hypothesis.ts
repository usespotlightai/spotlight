import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import type { UsageFinding } from '@maintenance/domain/value-objects/usage-finding.vo';

const thresholdOf = (finding: UsageFinding): string =>
  `${Number(finding.measure.threshold.toFixed(6))} ${finding.measure.unit}`;

const askOf = (finding: UsageFinding): string => {
  const { about, proposal } = finding;

  if (about?.kind === 'sequence' && proposal !== null) {
    return `${proposal}, and find a station config that brings it under ${thresholdOf(finding)}.`;
  }

  return about === null || about.kind === 'sequence'
    ? `Find a station config that brings it under ${thresholdOf(finding)}.`
    : `Try the station config without the ${about.kind} ${about.name}.`;
};

const evidenceOf = (finding: UsageFinding): string[] => [
  'What the runs show:',
  ...finding.shownFacts.map((each) => `- ${each.label}: ${each.value}`),
  ...(finding.examples.length > 0
    ? [
        'Example runs:',
        ...finding.examples.map(
          (each) => `- ${each.runId.value}: ${each.note}`,
        ),
      ]
    : []),
];

export const searchHypothesisOf = (pattern: Pattern): string => {
  const { evidence } = pattern;

  if (evidence.source === 'corrections') {
    return `People keep correcting the agents at this station for the same thing: ${pattern.summary}`;
  }

  const { finding } = evidence;

  return [
    `The runs at this station show a usage pattern: ${finding.summary}. ${askOf(finding)}`,
    '',
    ...evidenceOf(finding),
  ].join('\n');
};

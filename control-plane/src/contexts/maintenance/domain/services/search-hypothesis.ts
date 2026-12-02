import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { sentence } from '@maintenance/domain/services/usage-detectors/finding-text';
import type { ConfigSource } from '@maintenance/domain/value-objects/config-source';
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

// Where the live config of the station is: a config change reaches the runs only when a person applies it there.
const appliedFromOf = (source: ConfigSource | null): string =>
  source
    ? `The station config is applied from Terraform: \`${source.path}\` in the \`${source.repository}\` repository. A config change reaches the runs only when a person applies it there.`
    : 'The station config is applied from the Terraform of the team, and the line does not say where it is. A config change reaches the runs only when a person applies it there.';

export const searchHypothesisOf = (
  pattern: Pattern,
  source: ConfigSource | null,
): string => {
  const { evidence } = pattern;

  if (evidence.source === 'corrections') {
    return [
      `The agents at this station keep being corrected for the same thing: ${pattern.summary}`,
      '',
      appliedFromOf(source),
    ].join('\n');
  }

  const { finding } = evidence;

  return [
    `${sentence(`The runs at this station show a usage pattern: ${finding.summary}`)} ${askOf(finding)}`,
    '',
    ...evidenceOf(finding),
    '',
    appliedFromOf(source),
  ].join('\n');
};

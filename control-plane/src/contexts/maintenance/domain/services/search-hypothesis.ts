import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { spotlightToolOf } from '@maintenance/domain/services/spotlight-tool-faults';
import { sentence } from '@maintenance/domain/services/usage-detectors/finding-text';
import {
  type NamedConfigElement,
  namedConfigElementOf,
} from '@maintenance/domain/services/usage-pattern-type';
import { configCauseTextOf } from '@maintenance/domain/value-objects/config-cause';
import type { ConfigSource } from '@maintenance/domain/value-objects/config-source';
import type { UsageFinding } from '@maintenance/domain/value-objects/usage-finding.vo';
import { MAX_HYPOTHESIS_LENGTH } from '@shared-kernel/domain/value-objects/hypothesis-length';

const thresholdOf = (finding: UsageFinding): string =>
  `${Number(finding.measure.threshold.toFixed(6))} ${finding.measure.unit}`;

const elementAskOf = (
  element: NamedConfigElement,
  finding: UsageFinding,
): string => {
  switch (element.kind) {
    case 'tool':
      return `The agents call the tool ${element.name}, which the harness does not provide. Find a station config that brings it under ${thresholdOf(finding)}: tell the agents which tool to call instead, or give them this one.`;
    case 'skill':
      return `The calls use the skill ${element.name} of the station config. Find a station config that brings it under ${thresholdOf(finding)}: fix the skill, or how the prompt tells the agents to use it.`;
    case 'spotlight-command':
      return `Spotlight refuses how the agents call \`${element.name}\`. Find a station config that brings it under ${thresholdOf(finding)}: fix how the prompt or a skill tells the agents to call it.`;
    case 'spotlight-tool':
      return `The agents call \`${element.name}\`, which fails where \`${spotlightToolOf(element.fault)}\` works. Find a station config that brings it under ${thresholdOf(finding)}: tell the agents, in the prompt or a skill, to call that instead.`;
    case 'prompt':
      return `The station prompt asks the agents for it: “${element.name}” Find a station config that brings it under ${thresholdOf(finding)}: change that instruction, keeping what it is for.`;
    case 'hand-back':
      return `The agent of its maintenance task found the cause in the station config, not in the code: “${element.name}” Find a station config that brings it under ${thresholdOf(finding)}, starting from the change it names.`;
  }
};

const askOf = (finding: UsageFinding): string => {
  const { about, proposal } = finding;
  const element = namedConfigElementOf(finding);

  if (element) {
    return elementAskOf(element, finding);
  }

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

const linkedHeadOf = (each: Pattern): string =>
  `- ${each.summary} (linked: ${each.link?.reason ?? 'the same cause'})`;

const linkedFactsOf = (each: Pattern): string[] =>
  each.evidence.source === 'usage'
    ? each.evidence.finding.shownFacts.map(
        (fact) => `  - ${fact.label}: ${fact.value}`,
      )
    : [];

const LINKED_HEAD = [
  '',
  'The same cause, also seen as these patterns linked to it. One config change should remove them all; Spotlight checks each one on its own afterwards:',
];

const leftOut = (count: number): string =>
  `- And ${count} more linked ${count === 1 ? 'pattern' : 'patterns'}, left out for length.`;

// The patterns linked to the one searched for: with what their runs show while it all fits, else as many summaries as fit and how many were left out.
const withLinked = (hypothesis: string, linked: readonly Pattern[]): string => {
  if (linked.length === 0) {
    return hypothesis;
  }

  const full = [
    hypothesis,
    ...LINKED_HEAD,
    ...linked.flatMap((each) => [linkedHeadOf(each), ...linkedFactsOf(each)]),
  ].join('\n');

  if (full.length <= MAX_HYPOTHESIS_LENGTH) {
    return full;
  }

  for (let shown = linked.length; shown >= 0; shown -= 1) {
    const rest = linked.length - shown;
    const short = [
      hypothesis,
      ...LINKED_HEAD,
      ...linked.slice(0, shown).map(linkedHeadOf),
      ...(rest > 0 ? [leftOut(rest)] : []),
    ].join('\n');

    if (short.length <= MAX_HYPOTHESIS_LENGTH) {
      return short;
    }
  }

  return hypothesis;
};

const ownHypothesisOf = (
  pattern: Pattern,
  source: ConfigSource | null,
): string => {
  const { evidence } = pattern;

  if (evidence.source === 'corrections') {
    const { handBack } = pattern;

    return [
      `The agents at this station keep being corrected for the same thing: ${pattern.summary}`,
      ...(handBack
        ? [
            '',
            `The agent of its maintenance task found the cause in the station config, not in the code: “${configCauseTextOf({ kind: 'hand-back', note: handBack.reason })}”`,
          ]
        : []),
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

// What a station search for the pattern is asked to find, with the patterns linked to it that go to the same search.
export const searchHypothesisOf = (
  pattern: Pattern,
  source: ConfigSource | null,
  linked: readonly Pattern[] = [],
): string => withLinked(ownHypothesisOf(pattern, source), linked);

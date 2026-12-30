import { type AdoptionCounts } from '@insights/domain/services/adoption';
import { type HumanLoadCounts } from '@insights/domain/services/human-load';
import { rateOf } from '@insights/domain/services/measures';
import type { LeftBecause } from '@insights/domain/value-objects/left-because';

// What agents of the team did in the period with the questions of its tasks.
export interface AgentAnswers {
  // Answered before people got them.
  readonly answered: number;
  // Had first, and then left to people, by why.
  readonly left: Readonly<Record<LeftBecause, number>>;
  // Left to people, and nobody knows why.
  readonly leftUnknown: number;
  // Answers that a person corrected, also those to a question that people already had.
  readonly corrected: number;
}

export const NEVER_LEFT: AgentAnswers['left'] = {
  'passed-on': 0,
  'too-late': 0,
  'run-failed': 0,
  'said-nothing': 0,
  paused: 0,
  'at-ceiling': 0,
  'agent-gone': 0,
  stopped: 0,
  'needs-a-person': 0,
  'may-not-answer': 0,
};

// How many of the questions that agents had first they handled themselves. Only a reason that is theirs to answer for
// counts against them: not one for which a person or a rule kept the question from them, nor one that nobody knows.
// Null when there is no such question.
export const handledShareOf = ({
  answered,
  left,
}: Pick<AgentAnswers, 'answered' | 'left'>): number | null => {
  const handled = answered + left['passed-on'];
  const all =
    handled +
    left['too-late'] +
    left['run-failed'] +
    left['said-nothing'] +
    left['at-ceiling'];

  return rateOf(handled, all);
};

export interface PeopleCounts {
  readonly load: {
    readonly current: HumanLoadCounts;
    readonly previous: HumanLoadCounts;
  };
  readonly agentAnswers: AgentAnswers;
  readonly adoption: AdoptionCounts;
}

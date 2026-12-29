import { type AdoptionCounts } from '@insights/domain/services/adoption';
import { type HumanLoadCounts } from '@insights/domain/services/human-load';

// What agents of the team did in the period with the questions of its tasks.
export interface AgentAnswers {
  // Answered before people got them.
  readonly answered: number;
  // Had first, and then left to people.
  readonly passedOn: number;
  // Answers that a person corrected, also those to a question that people already had.
  readonly corrected: number;
}

export interface PeopleCounts {
  readonly load: {
    readonly current: HumanLoadCounts;
    readonly previous: HumanLoadCounts;
  };
  readonly agentAnswers: AgentAnswers;
  readonly adoption: AdoptionCounts;
}

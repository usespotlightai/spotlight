import type { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import type { FailureCause } from '@replays/domain/value-objects/failure-cause.vo';
import type { ReflectedTask } from '@replays/domain/value-objects/reflected-task.vo';
import type { ReflectionResult } from '@replays/domain/value-objects/reflection-result';
import type {
  SearchIterationKind,
  SearchIterationWork,
} from '@replays/domain/value-objects/search-iteration.vo';
import type { SearchProposal } from '@replays/domain/value-objects/search-proposal.vo';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export interface StoredSearchIterationWork {
  readonly kind: SearchIterationKind;
  readonly runId: RunId | null;
  readonly proposals: readonly SearchProposal[];
  readonly attempts: number;
  readonly unwritable: string | null;
  readonly incumbent: CandidateId | null;
  readonly result: ReflectionResult | null;
  readonly reflectedOn: readonly ReflectedTask[];
  readonly causes: readonly FailureCause[];
}

type Stored = StoredSearchIterationWork;

const AGENT_RUN =
  'has an agent run when, and only when, an agent proposes in it';

const BOTH = 'either proposes candidates or looks into failing tasks, not both';

const inconsistent = (problem: string): InconsistentStateError =>
  new InconsistentStateError('search iteration', problem);

const refuseIf = (fault: boolean, problem: string): void => {
  if (fault) {
    throw inconsistent(problem);
  }
};

const agentRunOf = (stored: Stored): RunId => {
  if (stored.runId === null) {
    throw inconsistent(AGENT_RUN);
  }

  return stored.runId;
};

const proposingOf = (stored: Stored) => {
  refuseIf(
    stored.attempts < stored.proposals.length,
    'holds more proposals than attempts',
  );
  refuseIf(
    stored.incumbent !== null ||
      stored.result !== null ||
      stored.reflectedOn.length > 0 ||
      stored.causes.length > 0,
    BOTH,
  );

  return {
    proposals: [...stored.proposals],
    attempts: stored.attempts,
    unwritable: stored.unwritable,
  };
};

const lookedOf = (stored: Stored) => {
  const { incumbent, reflectedOn, causes } = stored;

  refuseIf(
    incumbent === null && reflectedOn.length > 0,
    'looks into failing tasks without knowing whose failures they are',
  );
  refuseIf(
    causes.some(
      (each, at) =>
        !reflectedOn.some((task) => task.isAbout(each.taskId)) ||
        causes.findIndex((other) => other.isAbout(each.taskId)) !== at,
    ),
    'has one cause for each task it looked into, and none for others',
  );

  return incumbent === null
    ? null
    : { incumbent, reflectedOn: [...reflectedOn], causes: [...causes] };
};

export const searchIterationWorkOf = (stored: Stored): SearchIterationWork => {
  const { kind } = stored;

  switch (kind) {
    case 'request':
      refuseIf(stored.runId !== null, AGENT_RUN);

      return { kind, ...proposingOf(stored) };
    case 'propose':
      return { kind, runId: agentRunOf(stored), ...proposingOf(stored) };
    case 'reflect': {
      const runId = agentRunOf(stored);

      refuseIf(
        stored.attempts < stored.proposals.length,
        'holds more proposals than attempts',
      );
      refuseIf(stored.attempts > 0 || stored.unwritable !== null, BOTH);

      return { kind, runId, looked: lookedOf(stored), result: stored.result };
    }
  }
};

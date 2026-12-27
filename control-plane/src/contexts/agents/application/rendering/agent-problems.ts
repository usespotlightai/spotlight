import type { InvalidAgentError } from '@agents/domain/exceptions/invalid-agent.error';
import type { ImmutableFieldError } from '@shared-kernel/domain/exceptions/immutable-field.error';
import { ConfigurationProblem } from '@shared-kernel/domain/value-objects/configuration-problem.vo';
import { FieldPath } from '@shared-kernel/domain/value-objects/field-path.vo';

export const AGENTS_PATH = 'agents';

export const AgentProblems = {
  invalid(error: InvalidAgentError): ConfigurationProblem {
    return ConfigurationProblem.of({
      path: AGENTS_PATH,
      at: FieldPath.of([...error.field]),
      reason: error.because,
    });
  },

  immutableField(error: ImmutableFieldError): ConfigurationProblem {
    return ConfigurationProblem.of({
      path: AGENTS_PATH,
      at: FieldPath.of([error.field]),
      reason: error.because,
    });
  },

  nameTaken(name: string): ConfigurationProblem {
    return ConfigurationProblem.of({
      path: AGENTS_PATH,
      at: FieldPath.of(['name']),
      reason: `${name} is the name of another agent in this workspace. Please choose another name`,
    });
  },

  unknownHarness(harnesses: readonly string[]): ConfigurationProblem {
    return ConfigurationProblem.of({
      path: AGENTS_PATH,
      at: FieldPath.of(['harness']),
      reason: `must be one of ${harnesses.join(', ')}`,
    });
  },

  noSuchLine(line: string): ConfigurationProblem {
    return ConfigurationProblem.of({
      path: AGENTS_PATH,
      at: FieldPath.of(['tasks', 'lines']),
      reason: `the team has no line ${line}, so the agent starts no tasks on it`,
      severity: 'warning',
    });
  },
};

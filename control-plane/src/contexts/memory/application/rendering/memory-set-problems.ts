import type { InvalidMemorySetError } from '@memory/domain/exceptions/invalid-memory-set.error';
import type { ImmutableFieldError } from '@shared-kernel/domain/exceptions/immutable-field.error';
import { ConfigurationProblem } from '@shared-kernel/domain/value-objects/configuration-problem.vo';
import { FieldPath } from '@shared-kernel/domain/value-objects/field-path.vo';

export const MEMORY_SETS = 'memory-sets';

export const MemorySetProblems = {
  invalid(error: InvalidMemorySetError): ConfigurationProblem {
    return ConfigurationProblem.of({
      path: MEMORY_SETS,
      at: FieldPath.of([...error.field]),
      reason: error.because,
    });
  },

  immutableField(error: ImmutableFieldError): ConfigurationProblem {
    return ConfigurationProblem.of({
      path: MEMORY_SETS,
      at: FieldPath.of([error.field]),
      reason: error.because,
    });
  },

  notWritable(repository: string, path: string): ConfigurationProblem {
    return ConfigurationProblem.of({
      path: MEMORY_SETS,
      at: FieldPath.of(['source']),
      reason: `files do not match ${repository}/${path}, so Spotlight cannot add memories here`,
      severity: 'warning',
    });
  },

  notYetThere(field: 'line' | 'station'): ConfigurationProblem {
    return ConfigurationProblem.of({
      path: MEMORY_SETS,
      at: FieldPath.of([field]),
      reason: `names no ${field} of the ${field === 'line' ? 'team' : 'line'} yet. Apply refuses it unless the same apply creates the ${field}`,
      severity: 'warning',
    });
  },

  nowhere(field: 'line' | 'station', key: string): ConfigurationProblem {
    return ConfigurationProblem.of({
      path: MEMORY_SETS,
      at: FieldPath.of([field]),
      reason: `the ${field} ${key} no longer exists, so these memories apply nowhere`,
      severity: 'warning',
    });
  },
};

import type { InvalidHookError } from '@integrations/domain/exceptions/invalid-hook.error';
import type { HookRefusal } from '@integrations/domain/services/hook-refusals';
import type { ImmutableFieldError } from '@shared-kernel/domain/exceptions/immutable-field.error';
import { ConfigurationProblem } from '@shared-kernel/domain/value-objects/configuration-problem.vo';
import { FieldPath } from '@shared-kernel/domain/value-objects/field-path.vo';

export const HOOKS = 'hooks';

export const hookAt = (key: string): string => `${HOOKS}/${key}`;

export const HookProblems = {
  /** What a stored hook says that no hook is saved with any more. */
  storedOnly(key: string, { at, reason }: HookRefusal): ConfigurationProblem {
    return ConfigurationProblem.of({
      path: hookAt(key),
      at,
      reason: `${reason}. This hook stays as it is, but it cannot be saved again like this`,
      severity: 'warning',
    });
  },

  refused(key: string, { at, reason }: HookRefusal): ConfigurationProblem {
    return ConfigurationProblem.of({ path: hookAt(key), at, reason });
  },

  invalid(key: string, error: InvalidHookError): ConfigurationProblem {
    return ConfigurationProblem.of({
      path: hookAt(key),
      at: error.at,
      reason: error.because,
    });
  },

  immutableField(
    key: string,
    error: ImmutableFieldError,
  ): ConfigurationProblem {
    return ConfigurationProblem.of({
      path: hookAt(key),
      at: FieldPath.of([error.field]),
      reason: error.because,
    });
  },
};

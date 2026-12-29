import type { InjectionToken, Type } from '@nestjs/common';

// The compiler does not compare the tokens of a binding with the constructor. A token that is left out would be
// undefined at the first call that needs it, so the app does not start.
export const allInjected = (
  handler: Type,
  inject: readonly InjectionToken[],
): void => {
  if (inject.length !== handler.length) {
    throw new Error(
      `${handler.name} takes ${handler.length} dependencies, but its binding gives it ${inject.length}`,
    );
  }
};

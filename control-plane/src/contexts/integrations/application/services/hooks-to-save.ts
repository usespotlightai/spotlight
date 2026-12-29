import type {
  HookCompilerPort,
  ParsedHookDefinition,
} from '@integrations/application/ports/hook-compiler.port';
import { HookProblems } from '@integrations/application/rendering/hook-problems';

/** As compiled, but fails also with all that no hook is saved with. The aggregate refuses that too, but names only the first. */
export const hookToSave = (
  compiler: HookCompilerPort,
  definition: unknown,
): ParsedHookDefinition => {
  const compiled = compiler.compile(definition);

  return compiled.ok && compiled.refusedOnSaving.length > 0
    ? {
        ok: false,
        problems: compiled.refusedOnSaving.map((each) =>
          HookProblems.refused(compiled.hook.key.value, each),
        ),
      }
    : compiled;
};

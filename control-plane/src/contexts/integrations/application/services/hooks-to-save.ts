import type {
  HookCompilerPort,
  ParsedHookDefinition,
} from '@integrations/application/ports/hook-compiler.port';

/** As compiled, but fails also with what no hook is saved with any more. */
export const hookToSave = (
  compiler: HookCompilerPort,
  definition: unknown,
): ParsedHookDefinition => {
  const compiled = compiler.compile(definition);

  return compiled.ok && compiled.refusedOnSaving.length > 0
    ? { ok: false, problems: compiled.refusedOnSaving }
    : compiled;
};

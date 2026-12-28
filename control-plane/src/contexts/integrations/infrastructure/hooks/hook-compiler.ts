import type {
  HookCompilerPort,
  ParsedHookDefinition,
} from '@integrations/application/ports/hook-compiler.port';
import { hookRefusals } from '@integrations/infrastructure/hooks/hook-refusals';
import {
  compileHook,
  secretIn,
} from '@integrations/infrastructure/hooks/hook.compile';
import { hookSchema } from '@integrations/infrastructure/hooks/hook.schema';
import type { ExpressionEnginePort } from '@platform/expressions/expression-engine.port';

export class HookCompiler implements HookCompilerPort {
  constructor(private readonly expressions: ExpressionEnginePort) {}

  compile(raw: unknown): ParsedHookDefinition {
    const compiled = compileHook(raw, this.expressions);
    const read = hookSchema.safeParse(raw);
    const refusals = read.success ? hookRefusals(read.data) : [];

    if (compiled.ok && refusals.length > 0) {
      return { ok: false, problems: refusals };
    }

    return compiled.ok
      ? {
          ok: true,
          hook: compiled.ir.hook,
          document: compiled.document,
          secret: secretIn(raw),
        }
      : compiled;
  }
}

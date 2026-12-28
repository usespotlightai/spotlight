import type {
  HookCompilerPort,
  ParsedHookDefinition,
} from '@integrations/application/ports/hook-compiler.port';
import { HookProblems } from '@integrations/application/rendering/hook-problems';
import {
  type HookRefusal,
  hookRefusals,
  type WrittenText,
} from '@integrations/domain/services/hook-refusals';
import {
  compileHook,
  secretIn,
} from '@integrations/infrastructure/hooks/hook.compile';
import {
  type HookFile,
  hookSchema,
} from '@integrations/infrastructure/hooks/hook.schema';
import { piecesIn } from '@integrations/infrastructure/integrations/templating';
import type { ExpressionEnginePort } from '@platform/expressions/expression-engine.port';

const writtenText = (raw: string): WrittenText => {
  const parts: (string | null)[] = [];
  let from = 0;

  for (const { at, written } of piecesIn(raw)) {
    parts.push(raw.slice(from, at), null);
    from = at + written.length;
  }

  return [...parts, raw.slice(from)];
};

const refusalsIn = (file: HookFile): readonly HookRefusal[] =>
  hookRefusals({
    paths: file.match.paths,
    requests: file.steps.map(({ request }) =>
      request
        ? {
            url: writtenText(request.url),
            headers: Object.fromEntries(
              Object.entries(request.headers).map(([name, value]) => [
                name,
                writtenText(value),
              ]),
            ),
            fromNetwork: request.from === 'network',
          }
        : null,
    ),
  });

export class HookCompiler implements HookCompilerPort {
  constructor(private readonly expressions: ExpressionEnginePort) {}

  compile(raw: unknown): ParsedHookDefinition {
    const compiled = compileHook(raw, this.expressions);
    const read = hookSchema.safeParse(raw);
    const refusedOnSaving = read.success ? refusalsIn(read.data) : [];

    return compiled.ok
      ? {
          ok: true,
          hook: compiled.ir.hook,
          document: compiled.document,
          secret: secretIn(raw),
          refusedOnSaving,
        }
      : {
          ok: false,
          problems: [
            ...compiled.problems,
            ...(read.success
              ? refusedOnSaving.map((each) =>
                  HookProblems.refused(read.data.key, each),
                )
              : []),
          ],
        };
  }
}

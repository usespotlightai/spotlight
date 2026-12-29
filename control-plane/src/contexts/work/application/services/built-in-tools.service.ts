import type { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import type { BuiltInToolUse } from '@work/application/ports/built-in-tool-uses.port';
import type {
  ResolvedTool,
  ToolContext,
} from '@work/application/ports/integration-tools.port';
import { actsAsItsApprover } from '@work/application/rendering/acts-as-its-approver';
import type { ChatToolExtensions } from '@work/application/services/chat-tool-extensions.service';
import {
  BUILT_IN_TOOLS,
  builtInTool,
  OPEN_PULL_REQUEST,
} from '@work/domain/value-objects/built-in-tools';

export class BuiltInTools {
  constructor(
    private readonly uses: readonly BuiltInToolUse[],
    private readonly extensions: ChatToolExtensions,
  ) {
    for (const each of BUILT_IN_TOOLS) {
      if (!uses.some((use) => use.tool.equals(each.declared.tool))) {
        throw new Error(
          `Spotlight declares ${each.declared.tool.value}, and nothing here uses it`,
        );
      }
    }
  }

  resolve(tool: Tool, context: ToolContext): ResolvedTool | null {
    const built = builtInTool(tool);
    const use = this.uses.find((each) => each.tool.equals(tool));

    if (!built && context.kind === 'chat') {
      return this.extensions.resolve(tool, context);
    }

    return built && use && built.worksOn.includes(context.kind)
      ? {
          declared:
            context.kind === 'chat' &&
            !context.requester &&
            tool.equals(OPEN_PULL_REQUEST)
              ? built.declared.withApproval(actsAsItsApprover(tool))
              : built.declared,
          actingAs: null,
          missing: null,
          personRule: null,
          defaultFor: () => undefined,
          effectKey: () => (built.oncePerRun ? 'once-per-run' : null),
          call: async (inputs) => ({
            outcome: 'answered',
            output: await use.call(context, inputs),
          }),
          reconcile: async (inputs, startedAt) =>
            use.reconcile
              ? use.reconcile(context, inputs, startedAt)
              : { kind: 'unknown' },
        }
      : null;
  }
}

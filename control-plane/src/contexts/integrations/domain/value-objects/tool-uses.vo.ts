import type { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import type { ToolName } from '@integrations/domain/value-objects/tool-name.vo';

export interface ToolUse {
  // One tool, or an integration for every tool that it offers.
  readonly tool: ToolName | IntegrationKey;
  readonly by: string;
}

export class ToolUses {
  private readonly kind = 'tool-uses';

  private constructor(readonly uses: readonly ToolUse[]) {}

  static of(uses: readonly ToolUse[]): ToolUses {
    return new ToolUses(uses.map((each) => ({ ...each })));
  }

  static none(): ToolUses {
    return new ToolUses([]);
  }

  ofAny(tools: readonly (ToolName | IntegrationKey)[]): ToolUses {
    return new ToolUses(
      this.uses.filter((each) =>
        tools.some((tool) => tool.value === each.tool.value),
      ),
    );
  }

  get isEmpty(): boolean {
    return this.uses.length === 0;
  }

  equals(other: ToolUses): boolean {
    return (
      other instanceof ToolUses &&
      this.uses.length === other.uses.length &&
      this.uses.every(
        (each, index) =>
          each.tool.value === other.uses[index]?.tool.value &&
          each.by === other.uses[index]?.by,
      )
    );
  }
}

import type { Tool } from '@shared-kernel/domain/value-objects/tool.vo';

// Which integration tools a named agent may use. Its team gave it single tools, or an integration with all of them.
export const AgentToolRights = {
  allows(given: readonly Tool[], tool: Tool): boolean {
    return (
      tool.origin === 'integration' &&
      given.some((each) => each.equals(tool) || each.value === tool.integration)
    );
  },
};

import type { DefinedIntegration } from '@integrations/application/ports/defined-integrations.port';
import type {
  IntegrationRuntimePort,
  ResolvedTool,
} from '@integrations/application/ports/integration-runtime.port';
import type { TaskView } from '@integrations/application/ports/tasks-for-hooks.port';
import type { ToolName } from '@integrations/domain/value-objects/tool-name.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

export const hookStepTool = (
  integrations: IntegrationRuntimePort,
  definitions: readonly DefinedIntegration[],
  tool: ToolName,
  task: TaskView,
): Promise<ResolvedTool | null> => integrations.tool(definitions, tool, task);

export const offeredHookStepTool = (
  integrations: IntegrationRuntimePort,
  definitions: readonly DefinedIntegration[],
  tool: ToolName,
  teamId: TeamId,
): Promise<ResolvedTool | null> =>
  integrations.lookupTool(definitions, tool, teamId);

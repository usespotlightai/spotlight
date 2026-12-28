import type { AgentRecordsPort } from '@agents/application/ports/agent-records.port';
import type { HookToolsPort } from '@integrations/application/ports/hook-tools.port';
import { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import { ToolName } from '@integrations/domain/value-objects/tool-name.vo';
import { ToolUses } from '@integrations/domain/value-objects/tool-uses.vo';
import type { EnabledAtStationsPort } from '@lines/application/ports/enabled-at-stations.port';
import type { StationReferenceLocksPort } from '@lines/application/ports/station-reference-locks.port';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

export class EnabledTools {
  constructor(
    private readonly enabledAtStations: EnabledAtStationsPort,
    private readonly hooks: HookToolsPort,
    private readonly agents: AgentRecordsPort,
    private readonly locks: StationReferenceLocksPort,
  ) {}

  // Taken before the uses are read, so none is added until what they allow is saved.
  async lock(teamId: TeamId): Promise<void> {
    await this.locks.lock(teamId);
  }

  async onTeam(teamId: TeamId): Promise<ToolUses> {
    // One after the other: the transaction they are read in holds one connection.
    const stations = await this.enabledAtStations.onTeam(teamId, 'tool');
    const hooks = await this.hooks.ofTeam(teamId);
    const agents = await this.agents.ofTeam(teamId);

    return ToolUses.of([
      ...stations.flatMap((each) => {
        const tool = ToolName.parsed(each.name);

        return tool
          ? [{ tool, by: `the station ${each.line}/${each.station}` }]
          : [];
      }),
      ...hooks.flatMap((hook) =>
        hook.tools.map((tool) => ({
          tool,
          by: `the hook ${hook.hook.value}`,
        })),
      ),
      ...agents.flatMap((agent) =>
        agent.tools.map((granted) => ({
          tool: ToolName.parsed(granted) ?? IntegrationKey.rehydrate(granted),
          by: `the agent ${agent.key}`,
        })),
      ),
    ]);
  }
}

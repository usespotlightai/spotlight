import type {
  AgentsPort,
  TeamAgent,
} from '@agents/application/ports/agents.port';
import type { PersonReaderPort } from '@identity/application/ports/person-reader.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import type { ToolDeclaration } from '@work/application/contracts/tools.contract';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { ThreadStart } from '@work/application/rendering/chat-briefing';
import { NamedAgents } from '@work/application/services/named-agents.service';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';

export const agentsOf = (agents: readonly TeamAgent[]): AgentsPort => ({
  find: async (id) => agents.find((each) => each.id.equals(id)) ?? null,
  ceilingHoldOf: async () => 'none',
  ofTeam: async (teamId) => agents.filter((each) => each.teamId.equals(teamId)),
  byName: async (_, name) => agents.find((each) => each.name === name) ?? null,
  oldestOfTeam: async (teamId) =>
    agents.find((each) => each.teamId.equals(teamId)) ?? null,
});

export const namedAgentsOf = (
  over: {
    readonly agents?: readonly TeamAgent[];
    readonly lines?: readonly LineMap[];
    readonly people?: PersonReaderPort;
    readonly startedFrom?: ThreadStart;
    readonly provided?: readonly ToolDeclaration[];
  } = {},
): NamedAgents =>
  new NamedAgents(
    agentsOf(over.agents ?? []),
    partial<LineMapsPort>({ ofTeam: async () => over.lines ?? [] }),
    over.people ?? { find: async () => null, findMany: async () => new Map() },
    { find: async () => null, inWorkspace: async () => [] },
    { provided: async () => over.provided ?? [] },
    { mainMessage: async () => over.startedFrom ?? null },
  );

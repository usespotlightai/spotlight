import type { AgentRecord } from '@agents/application/contracts/agent-record.contract';
import type { AgentRecordsPort } from '@agents/application/ports/agent-records.port';
import type { HookToolsPort } from '@integrations/application/ports/hook-tools.port';
import { EnabledTools } from '@integrations/application/services/enabled-tools.service';
import type { EnabledAtStationsPort } from '@lines/application/ports/enabled-at-stations.port';
import type { StationReferenceLocksPort } from '@lines/application/ports/station-reference-locks.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { describe, expect, it } from 'vitest';

const usesWith = async (tools: readonly string[]) => {
  const enabled = new EnabledTools(
    partial<EnabledAtStationsPort>({ onTeam: async () => [] }),
    partial<HookToolsPort>({ ofTeam: async () => [] }),
    partial<AgentRecordsPort>({
      ofTeam: async () => [partial<AgentRecord>({ key: 'juno', tools })],
    }),
    partial<StationReferenceLocksPort>({}),
  );

  return (await enabled.onTeam(TeamId.of('team_1'))).uses.map(
    ({ tool, by }) => `${tool.value} by ${by}`,
  );
};

describe('EnabledTools', () => {
  it('counts what an agent may use: one tool, or an integration as a whole', async () => {
    expect(await usesWith(['linear.comment', 'sentry'])).toEqual([
      'linear.comment by the agent juno',
      'sentry by the agent juno',
    ]);
  });
});

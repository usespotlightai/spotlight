import type { ClearDefaultAssignees } from '@lines/application/events/handlers/clear-default-assignees.handler';
import type { DeleteTeamLines } from '@lines/application/events/handlers/delete-team-lines.handler';
import type { SeedLines } from '@lines/application/events/handlers/seed-lines.handler';
import { appliedCommitsInMemory } from '@lines/application/ports/applied-commit-ledger.fake-spec';
import { linesSubscribers } from '@lines/presentation/events/lines.subscribers';
import {
  TEAM_DELETED,
  type TeamDeletedIntegrationEvent,
} from '@shared-kernel/application/integration-events/team-deleted.integration-event';
import {
  WORKSPACE_DELETED,
  type WorkspaceDeletedIntegrationEvent,
} from '@shared-kernel/application/integration-events/workspace-deleted.integration-event';
import { anOutboxRecord } from '@shared-kernel/application/ports/domain-event-subscriber.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { SourceCommit } from '@shared-kernel/domain/value-objects/source-commit.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const deletedTeam: TeamDeletedIntegrationEvent = {
  kind: TEAM_DELETED,
  workspaceId: 'ws_1',
  teamId: 'team_1',
  key: 'core',
};

const deletedWorkspace: WorkspaceDeletedIntegrationEvent = {
  kind: WORKSPACE_DELETED,
  workspaceId: 'ws_1',
  slug: 'acme',
};

const applied = (workspaceId: string, teamId: string, lineId: string) => ({
  workspaceId: WorkspaceId.of(workspaceId),
  teamId: TeamId.of(teamId),
  lineId: LineId.of(lineId),
  lineVersion: 1,
  stationIds: [],
  commit: SourceCommit.of({ repository: 'acme/config', sha: 'a'.repeat(40) }),
  appliedAt: new Date('2026-11-28T09:00:00.000Z'),
});

const setUp = async () => {
  const ledger = appliedCommitsInMemory();

  await ledger.record(applied('ws_1', 'team_1', 'line_1'));
  await ledger.record(applied('ws_1', 'team_2', 'line_2'));
  await ledger.record(applied('ws_2', 'team_3', 'line_3'));

  const subscribers = linesSubscribers({
    seeding: partial<SeedLines>({}),
    deleting: partial<DeleteTeamLines>({}),
    clearing: partial<ClearDefaultAssignees>({}),
    ledger,
  });
  const named = (name: string) => {
    const found = subscribers.find((each) => each.name === name);

    if (!found) {
      throw new Error(`no subscriber ${name}`);
    }

    return found;
  };

  return { ledger, named };
};

describe('linesSubscribers', () => {
  it('erases the commits applied to the lines of a deleted team', async () => {
    const { ledger, named } = await setUp();

    await named('lines.erase-applied-commits-of-deleted-team').handle(
      deletedTeam,
      anOutboxRecord(),
    );

    expect(ledger.recorded.map((each) => each.lineId.value)).toEqual([
      'line_2',
      'line_3',
    ]);
  });

  it('erases the commits applied to the lines of a deleted workspace', async () => {
    const { ledger, named } = await setUp();

    await named('lines.erase-applied-commits-of-deleted-workspace').handle(
      deletedWorkspace,
      anOutboxRecord(),
    );

    expect(ledger.recorded.map((each) => each.lineId.value)).toEqual([
      'line_3',
    ]);
  });
});

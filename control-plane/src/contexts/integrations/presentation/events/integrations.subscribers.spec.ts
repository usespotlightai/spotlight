import type { RefreshIntegrationSpecHandler } from '@integrations/application/commands/handlers/refresh-integration-spec.handler';
import type { AgentSlackApps } from '@integrations/application/services/agent-slack-apps.service';
import type { DeleteTeamIntegrations } from '@integrations/application/services/delete-team-integrations.service';
import type { InboundDeliveryRetention } from '@integrations/application/services/inbound-delivery-retention.service';
import type { InferOutputSchemas } from '@integrations/application/services/infer-output-schemas.service';
import type { IntegrationCursors } from '@integrations/application/services/integration-cursors.service';
import type { LifecycleHookTriggers } from '@integrations/application/services/lifecycle-hook-triggers.service';
import type { MemberConnections } from '@integrations/application/services/member-connections.service';
import type { PullRequestConflictReactions } from '@integrations/application/services/pull-request-conflict-reactions.service';
import type { ReconciledCloseReactions } from '@integrations/application/services/reconciled-close-reactions.service';
import type { RefusedRerunReactions } from '@integrations/application/services/refused-rerun-reactions.service';
import { IntegrationConnection } from '@integrations/domain/aggregates/integration-connection.aggregate';
import { ConnectionOwner } from '@integrations/domain/value-objects/connection-owner.vo';
import { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import { OAuthTokens } from '@integrations/domain/value-objects/oauth-tokens.vo';
import { OAuth2ClientId } from '@integrations/domain/value-objects/oauth2-client-id.vo';
import { goingTo } from '@integrations/integrations.tokens.fake-spec';
import { integrationsSubscribers } from '@integrations/presentation/events/integrations.subscribers';
import {
  CHECKS_RERUN_REFUSED,
  type ChecksRerunRefusedIntegrationEvent,
} from '@shared-kernel/application/integration-events/checks-rerun-refused.integration-event';
import {
  PULL_REQUEST_CLOSED,
  type PullRequestClosedIntegrationEvent,
} from '@shared-kernel/application/integration-events/pull-request-closed.integration-event';
import {
  PULL_REQUEST_CONFLICTED,
  type PullRequestConflictedIntegrationEvent,
} from '@shared-kernel/application/integration-events/pull-request-conflicted.integration-event';
import {
  WORKSPACE_MEMBER_ACCESS_ENDED,
  type WorkspaceMemberAccessEndedIntegrationEvent,
} from '@shared-kernel/application/integration-events/workspace-member-access-ended.integration-event';
import { anOutboxRecord } from '@shared-kernel/application/ports/domain-event-subscriber.fake-spec';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { ConnectionAsksPort } from '@work/application/ports/connection-asks.port';
import { describe, expect, it, vi } from 'vitest';

const connected = (owner: ConnectionOwner): DomainEvent | undefined =>
  IntegrationConnection.connectFrom({
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    integration: IntegrationKey.of('linear'),
    owner,
    client: OAuth2ClientId.of('client_1'),
    tokens: OAuthTokens.of({ accessToken: 'lin-1' }),
    agreed: goingTo('https://api.linear.app'),
    at: new Date('2026-09-01T00:00:00.000Z'),
  }).pullEvents()[0];

const subscribersWith = (
  execute: RefreshIntegrationSpecHandler['execute'],
  answer: ConnectionAsksPort['answer'],
) =>
  integrationsSubscribers(
    partial<DeleteTeamIntegrations>({}),
    partial<LifecycleHookTriggers>({}),
    partial<RefreshIntegrationSpecHandler>({ execute }),
    partial<InferOutputSchemas>({}),
    { answer },
    partial<IntegrationCursors>({}),
    partial<InboundDeliveryRetention>({}),
    partial<MemberConnections>({}),
    partial<PullRequestConflictReactions>({}),
    partial<ReconciledCloseReactions>({}),
    partial<RefusedRerunReactions>({}),
    partial<AgentSlackApps>({}),
  );

const handledBy = async (
  name: string,
  owner: ConnectionOwner,
  execute: RefreshIntegrationSpecHandler['execute'],
  answer: ConnectionAsksPort['answer'],
) => {
  const subscriber = subscribersWith(execute, answer).find(
    (each) => each.name === name,
  );
  const event = connected(owner);

  if (subscriber && event) {
    await subscriber.handle(event, anOutboxRecord());
  }
};

const refreshSpecOn = async (owner: ConnectionOwner) => {
  const execute = vi.fn(async () => undefined);

  await handledBy(
    'integrations.refresh-spec-when-an-integration-connected',
    owner,
    execute,
    vi.fn(),
  );

  return execute;
};

const asksAnsweredOn = async (owner: ConnectionOwner) => {
  const answer = vi.fn(async () => undefined);

  await handledBy(
    'integrations.answer-asks-to-connect',
    owner,
    vi.fn(),
    answer,
  );

  return answer;
};

describe('integrationsSubscribers', () => {
  it('refreshes the spec of an integration once the team connects it', async () => {
    expect(await refreshSpecOn(ConnectionOwner.team())).toHaveBeenCalledOnce();
  });

  it('leaves the spec alone when a person connects their own account', async () => {
    expect(
      await refreshSpecOn(ConnectionOwner.person(UserId.of('user_1'))),
    ).not.toHaveBeenCalled();
  });

  it('answers the asks to connect when a person connects their own account', async () => {
    expect(
      await asksAnsweredOn(ConnectionOwner.person(UserId.of('user_1'))),
    ).toHaveBeenCalledWith({
      teamId: TeamId.of('team_1'),
      integration: 'linear',
      personId: UserId.of('user_1'),
    });
  });

  it('answers no ask when the team connects', async () => {
    expect(await asksAnsweredOn(ConnectionOwner.team())).not.toHaveBeenCalled();
  });

  it('disconnects a member once their access ends', async () => {
    const disconnect = vi.fn(async () => {});
    const subscriber = integrationsSubscribers(
      partial<DeleteTeamIntegrations>({}),
      partial<LifecycleHookTriggers>({}),
      partial<RefreshIntegrationSpecHandler>({}),
      partial<InferOutputSchemas>({}),
      { answer: vi.fn() },
      partial<IntegrationCursors>({}),
      partial<InboundDeliveryRetention>({}),
      partial<MemberConnections>({ disconnect }),
      partial<PullRequestConflictReactions>({}),
      partial<ReconciledCloseReactions>({}),
      partial<RefusedRerunReactions>({}),
      partial<AgentSlackApps>({}),
    ).find((each) => each.kinds.includes(WORKSPACE_MEMBER_ACCESS_ENDED));

    const ended: WorkspaceMemberAccessEndedIntegrationEvent = {
      kind: WORKSPACE_MEMBER_ACCESS_ENDED,
      workspaceId: 'ws_1',
      userId: 'user_1',
    };

    await subscriber?.handle(ended, anOutboxRecord());

    expect(disconnect).toHaveBeenCalledWith(
      WorkspaceId.of('ws_1'),
      UserId.of('user_1'),
    );
  });

  it('reacts to a pull request that conflicts once for each event', async () => {
    const conflicted = vi.fn(async () => {});
    const subscriber = integrationsSubscribers(
      partial<DeleteTeamIntegrations>({}),
      partial<LifecycleHookTriggers>({}),
      partial<RefreshIntegrationSpecHandler>({}),
      partial<InferOutputSchemas>({}),
      { answer: vi.fn() },
      partial<IntegrationCursors>({}),
      partial<InboundDeliveryRetention>({}),
      partial<MemberConnections>({}),
      partial<PullRequestConflictReactions>({ conflicted }),
      partial<ReconciledCloseReactions>({}),
      partial<RefusedRerunReactions>({}),
      partial<AgentSlackApps>({}),
    ).find((each) => each.kinds.includes(PULL_REQUEST_CONFLICTED));

    const event: PullRequestConflictedIntegrationEvent = {
      kind: PULL_REQUEST_CONFLICTED,
      workspaceId: 'ws_1',
      pullRequest: 'https://github.com/acme/api/pull/18',
      repository: 'acme/api',
      branch: 'spotlight/fix-the-queue',
      base: 'main',
      baseMoved: false,
      at: '2026-11-20T00:00:00.000Z',
    };

    await subscriber?.handle(event, anOutboxRecord('evt_1'));

    expect(conflicted).toHaveBeenCalledWith(
      WorkspaceId.of('ws_1'),
      {
        pullRequest: 'https://github.com/acme/api/pull/18',
        branch: 'spotlight/fix-the-queue',
        base: 'main',
      },
      'github-conflict:evt_1',
    );
  });

  it('reacts to a close that GitHub never reported, and to no close its webhook reported', async () => {
    const closed = vi.fn(async () => {});
    const subscriber = integrationsSubscribers(
      partial<DeleteTeamIntegrations>({}),
      partial<LifecycleHookTriggers>({}),
      partial<RefreshIntegrationSpecHandler>({}),
      partial<InferOutputSchemas>({}),
      { answer: vi.fn() },
      partial<IntegrationCursors>({}),
      partial<InboundDeliveryRetention>({}),
      partial<MemberConnections>({}),
      partial<PullRequestConflictReactions>({}),
      partial<ReconciledCloseReactions>({ closed }),
      partial<RefusedRerunReactions>({}),
      partial<AgentSlackApps>({}),
    ).find(
      (each) =>
        each.name === 'integrations.react-to-a-reconciled-pull-request-close',
    );

    const event: PullRequestClosedIntegrationEvent = {
      kind: PULL_REQUEST_CLOSED,
      workspaceId: 'ws_1',
      pullRequest: 'https://github.com/acme/api/pull/66',
      repository: 'acme/api',
      gitHubId: 66,
      closedAt: '2026-11-30T22:59:00.000Z',
      merged: true,
      mergeCommit: 'a'.repeat(40),
    };

    await subscriber?.handle(event, anOutboxRecord('evt_1'));
    const reconciled: PullRequestClosedIntegrationEvent = {
      ...event,
      reconciled: true,
    };

    await subscriber?.handle(reconciled, anOutboxRecord('evt_2'));

    expect(closed).toHaveBeenCalledExactlyOnceWith(
      WorkspaceId.of('ws_1'),
      {
        pullRequest: 'https://github.com/acme/api/pull/66',
        merged: true,
        closedAt: new Date('2026-11-30T22:59:00.000Z'),
      },
      'github-reconciled-close:evt_2',
    );
  });
  it('hands work the checks GitHub would not run again, once for its record', async () => {
    const refused = vi.fn(async () => {});
    const subscriber = integrationsSubscribers(
      partial<DeleteTeamIntegrations>({}),
      partial<LifecycleHookTriggers>({}),
      partial<RefreshIntegrationSpecHandler>({}),
      partial<InferOutputSchemas>({}),
      { answer: vi.fn() },
      partial<IntegrationCursors>({}),
      partial<InboundDeliveryRetention>({}),
      partial<MemberConnections>({}),
      partial<PullRequestConflictReactions>({}),
      partial<ReconciledCloseReactions>({}),
      partial<RefusedRerunReactions>({ refused }),
      partial<AgentSlackApps>({}),
    ).find((each) => each.kinds.includes(CHECKS_RERUN_REFUSED));

    const event: ChecksRerunRefusedIntegrationEvent = {
      kind: CHECKS_RERUN_REFUSED,
      workspaceId: 'ws_1',
      pullRequest: 'https://github.com/acme/api/pull/66',
      repository: 'acme/api',
      branch: 'fix-the-queue',
      checks: ['api / test'],
    };

    await subscriber?.handle(event, anOutboxRecord('evt_1'));

    expect(refused).toHaveBeenCalledExactlyOnceWith(
      WorkspaceId.of('ws_1'),
      {
        pullRequest: 'https://github.com/acme/api/pull/66',
        branch: 'fix-the-queue',
        checks: ['api / test'],
      },
      'github-rerun-refused:evt_1',
    );
  });
});

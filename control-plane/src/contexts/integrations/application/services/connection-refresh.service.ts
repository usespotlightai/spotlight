import type { DefinedIntegrationsPort } from '@integrations/application/ports/defined-integrations.port';
import type {
  IntegrationRuntimePort,
  RefreshResult,
} from '@integrations/application/ports/integration-runtime.port';
import type { WaitPort } from '@integrations/application/ports/wait.port';
import type { AgreedDestinations } from '@integrations/application/services/agreed-destinations.service';
import { IntegrationConnection } from '@integrations/domain/aggregates/integration-connection.aggregate';
import { IntegrationConnectionVersionConflictError } from '@integrations/domain/exceptions/integration-connection-version-conflict.error';
import type { IntegrationConnectionRepository } from '@integrations/domain/repositories/integration-connection.repository';
import type { AccessToken } from '@integrations/domain/value-objects/access-token.vo';
import type { ConnectionOwner } from '@integrations/domain/value-objects/connection-owner.vo';
import type { RenewedAccess } from '@integrations/domain/value-objects/connection-token.vo';
import type { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import { TokenDestinations } from '@integrations/domain/value-objects/token-destinations.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

const WATCH_EVERY_MS = 250;

const MAX_SAVE_ATTEMPTS = 3;

export class ConnectionRefresh {
  constructor(
    private readonly connections: IntegrationConnectionRepository,
    private readonly defined: DefinedIntegrationsPort,
    private readonly runtime: IntegrationRuntimePort,
    private readonly clock: ClockPort,
    private readonly wait: WaitPort,
    private readonly destinations: AgreedDestinations,
  ) {}

  async afterUnauthorized(
    teamId: TeamId,
    integration: IntegrationKey,
    owner: ConnectionOwner,
    unauthorizedToken: AccessToken,
  ): Promise<RenewedAccess | null> {
    const watches = IntegrationConnection.refreshLeaseMs / WATCH_EVERY_MS;

    for (let round = 0; round <= watches; round++) {
      const found = await this.connections.of(teamId, integration, owner);

      if (!found?.usable) {
        return null;
      }

      if (!found.hasToken(unauthorizedToken)) {
        return {
          access: found.accessToken,
          agreed: await this.destinations.of(found),
        };
      }

      if (!found.refreshable) {
        return null;
      }

      const now = this.clock.now();

      if (found.isClaimedAt(now)) {
        await this.wait.for(WATCH_EVERY_MS);
        continue;
      }

      const claimed = await this.claimed(found, now);

      if (claimed) {
        return this.refreshedToken(claimed);
      }
    }

    return null;
  }

  async ahead(
    connection: IntegrationConnection,
  ): Promise<RefreshResult['kind'] | null> {
    const now = this.clock.now();

    if (!connection.needsRefresh(now)) {
      return null;
    }

    const claimed = await this.claimed(connection, now);

    if (!claimed) {
      return null;
    }

    const result = await this.refreshClaimed(claimed, claimed.isOverAt(now));

    return result.kind;
  }

  private async claimed(
    connection: IntegrationConnection,
    now: Date,
  ): Promise<IntegrationConnection | null> {
    const settled = await this.destinations.settled(connection);

    // Settling reads the connection again, and another server can have been first.
    if (
      !settled.refreshable ||
      settled.isClaimedAt(now) ||
      !settled.hasToken(connection.accessToken)
    ) {
      return null;
    }

    const claimed = settled.claimRefresh(now);

    try {
      await this.connections.save(claimed);
    } catch (error) {
      if (error instanceof IntegrationConnectionVersionConflictError) {
        return null;
      }

      throw error;
    }

    const current = await this.connections.of(
      claimed.teamId,
      claimed.integration,
      claimed.owner,
    );
    const claim = claimed.refreshClaim;

    return claim && current?.refreshClaim?.equals(claim) ? current : null;
  }

  private async refreshedToken(
    claimed: IntegrationConnection,
  ): Promise<RenewedAccess | null> {
    // The service refused the token, so it is over whatever its time says.
    const result = await this.refreshClaimed(claimed, true);

    return result.kind === 'refreshed'
      ? {
          access: result.tokens.accessToken,
          agreed: claimed.agreed ?? TokenDestinations.nowhere(),
        }
      : null;
  }

  private async refreshClaimed(
    claimed: IntegrationConnection,
    over: boolean,
  ): Promise<RefreshResult> {
    const refreshToken = claimed.refreshToken;

    if (!refreshToken) {
      return { kind: 'not-refreshable' };
    }

    let result: RefreshResult;

    try {
      result = await this.runtime.refresh(
        await this.defined.ofTeam(claimed.teamId),
        { teamId: claimed.teamId, workspaceId: claimed.workspaceId },
        claimed.integration,
        refreshToken,
        (client) => claimed.madeThrough(client),
        claimed.agreed ?? TokenDestinations.nowhere(),
      );
    } catch (error) {
      await this.saveWithRetry(claimed, refreshToken, (current) =>
        current.refreshReleasedBy(claimed),
      );
      throw error;
    }

    const at = this.clock.now();

    if (result.kind === 'refreshed') {
      await this.saveWithRetry(claimed, refreshToken, (current) =>
        current.refreshedWith(result.tokens, result.tokenUrl),
      );
    }

    if (
      result.kind === 'failed' ||
      result.kind === 'other-client' ||
      (result.kind === 'moved-token-url' && over)
    ) {
      await this.saveWithRetry(claimed, refreshToken, (current) =>
        current.refreshFailedFor(claimed, at),
      );
    }

    if (
      result.kind === 'not-refreshable' ||
      result.kind === 'no-client' ||
      result.kind === 'other-token-url' ||
      (result.kind === 'moved-token-url' && !over)
    ) {
      await this.saveWithRetry(claimed, refreshToken, (current) =>
        current.refreshReleasedBy(claimed),
      );
    }

    return result;
  }

  private async saveWithRetry(
    claimed: IntegrationConnection,
    used: AccessToken,
    change: (current: IntegrationConnection) => IntegrationConnection,
  ): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      // Read again also the first time, as another server can have written it since it was claimed.
      const current = await this.connections.of(
        claimed.teamId,
        claimed.integration,
        claimed.owner,
      );

      if (!current?.refreshesWith(used)) {
        return;
      }

      const changed = change(current);

      if (changed === current) {
        return;
      }

      try {
        await this.connections.save(changed);
        return;
      } catch (error) {
        if (
          !(error instanceof IntegrationConnectionVersionConflictError) ||
          attempt >= MAX_SAVE_ATTEMPTS
        ) {
          throw error;
        }
      }
    }
  }
}

import { IntegrationConnected } from '@integrations/domain/events/integration-connected.event';
import { RefreshClaimedError } from '@integrations/domain/exceptions/refresh-claimed.error';
import { isUsableConnection } from '@integrations/domain/services/integration-connection-status';
import type { AccessToken } from '@integrations/domain/value-objects/access-token.vo';
import type { ConnectionOwner } from '@integrations/domain/value-objects/connection-owner.vo';
import type { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import type { OAuthScope } from '@integrations/domain/value-objects/oauth-scope.vo';
import type { OAuthTokens } from '@integrations/domain/value-objects/oauth-tokens.vo';
import type { OAuth2ClientId } from '@integrations/domain/value-objects/oauth2-client-id.vo';
import { RefreshClaim } from '@integrations/domain/value-objects/refresh-claim.vo';
import type { RefreshToken } from '@integrations/domain/value-objects/refresh-token.vo';
import { TokenDestinations } from '@integrations/domain/value-objects/token-destinations.vo';
import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const REFRESH_AHEAD_MS = 5 * 60 * 1000;

const REFRESH_LEASE_MS = 30_000;

interface State {
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly integration: IntegrationKey;
  readonly owner: ConnectionOwner;
  readonly client: OAuth2ClientId;
  readonly accessToken: AccessToken;
  readonly refreshToken: RefreshToken | null;
  readonly expiresAt: Date | null;
  readonly scopes: readonly OAuthScope[];
  readonly linkedAccount: string | null;
  readonly refreshFailedAt: Date | null;
  readonly refreshClaim: RefreshClaim | null;
  // Null until Spotlight has decided it, for a connection from before it was stored. It allows nothing.
  readonly agreed: TokenDestinations | null;
  readonly connectedAt: Date;
  readonly version: number;
}

export class IntegrationConnection extends EventRecorder {
  private constructor(
    private readonly state: State,
    // When the stored connection was made, whatever was changed since it was read.
    private readonly storedSince: Date | null = null,
  ) {
    super();
  }

  static connectFrom(input: {
    workspaceId: WorkspaceId;
    teamId: TeamId;
    integration: IntegrationKey;
    owner: ConnectionOwner;
    client: OAuth2ClientId;
    tokens: OAuthTokens;
    agreed: TokenDestinations;
    at: Date;
  }): IntegrationConnection {
    const connection = new IntegrationConnection({
      workspaceId: input.workspaceId,
      teamId: input.teamId,
      integration: input.integration,
      owner: input.owner,
      client: input.client,
      accessToken: input.tokens.accessToken,
      refreshToken: input.tokens.refreshToken,
      expiresAt: input.tokens.expiresAt,
      scopes: input.tokens.scopes,
      linkedAccount: input.tokens.linkedAccount,
      refreshFailedAt: null,
      refreshClaim: null,
      agreed: input.agreed,
      connectedAt: input.at,
      version: 0,
    });

    connection.record(connection.connected());

    return connection;
  }

  static rehydrate(input: State): IntegrationConnection {
    if (input.version < 1) {
      throw new InconsistentStateError(
        'integration connection',
        'was stored without a version',
      );
    }

    if (input.refreshFailedAt !== null && input.refreshToken === null) {
      throw new InconsistentStateError(
        'integration connection',
        'had a failed refresh without a refresh token',
      );
    }

    if (input.refreshClaim !== null && input.refreshToken === null) {
      throw new InconsistentStateError(
        'integration connection',
        'was claimed for refresh without a refresh token',
      );
    }

    return new IntegrationConnection(input, input.connectedAt);
  }

  static refreshHorizon(now: Date): Date {
    return new Date(now.getTime() + REFRESH_AHEAD_MS);
  }

  static get refreshLeaseMs(): number {
    return REFRESH_LEASE_MS;
  }

  get workspaceId(): WorkspaceId {
    return this.state.workspaceId;
  }

  get teamId(): TeamId {
    return this.state.teamId;
  }

  get integration(): IntegrationKey {
    return this.state.integration;
  }

  get owner(): ConnectionOwner {
    return this.state.owner;
  }

  get client(): OAuth2ClientId {
    return this.state.client;
  }

  get accessToken(): AccessToken {
    return this.state.accessToken;
  }

  get refreshToken(): RefreshToken | null {
    return this.state.refreshToken;
  }

  get expiresAt(): Date | null {
    return this.state.expiresAt;
  }

  get scopes(): readonly OAuthScope[] {
    return this.state.scopes;
  }

  get linkedAccount(): string | null {
    return this.state.linkedAccount;
  }

  get refreshFailedAt(): Date | null {
    return this.state.refreshFailedAt;
  }

  get refreshClaim(): RefreshClaim | null {
    return this.state.refreshClaim;
  }

  get agreed(): TokenDestinations | null {
    return this.state.agreed;
  }

  get connectedAt(): Date {
    return this.state.connectedAt;
  }

  // Tells it from another one that was made in its place, as each counts its versions from the start.
  get connectedAtAsRead(): Date {
    return this.storedSince ?? this.state.connectedAt;
  }

  get usable(): boolean {
    return isUsableConnection(this.state);
  }

  get refreshable(): boolean {
    return this.state.refreshToken !== null && this.usable;
  }

  get version(): number {
    return this.state.version;
  }

  get isNew(): boolean {
    return this.state.version === 0;
  }

  needsRefresh(now: Date): boolean {
    const { expiresAt, refreshToken, refreshFailedAt } = this.state;

    if (expiresAt === null || refreshToken === null) {
      return false;
    }

    if (refreshFailedAt !== null || this.isClaimedAt(now)) {
      return false;
    }

    return (
      expiresAt.getTime() < IntegrationConnection.refreshHorizon(now).getTime()
    );
  }

  isOverAt(at: Date): boolean {
    return this.state.expiresAt !== null && this.state.expiresAt <= at;
  }

  isClaimedAt(now: Date): boolean {
    return this.state.refreshClaim?.isActiveAt(now) ?? false;
  }

  hasToken(token: AccessToken): boolean {
    return this.state.accessToken.equals(token);
  }

  refreshesWith(token: RefreshToken): boolean {
    return this.state.refreshToken?.equals(token) ?? false;
  }

  madeThrough(client: OAuth2ClientId): boolean {
    return this.state.client.equals(client);
  }

  reconnectedWith(
    tokens: OAuthTokens,
    client: OAuth2ClientId,
    agreed: TokenDestinations,
    at: Date,
  ): IntegrationConnection {
    const reconnected = this.with({
      client,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresAt: tokens.expiresAt,
      scopes: tokens.scopes,
      linkedAccount: tokens.linkedAccount,
      refreshFailedAt: null,
      refreshClaim: null,
      agreed,
      connectedAt: at,
    });

    reconnected.record(reconnected.connected());

    return reconnected;
  }

  claimRefresh(now: Date): IntegrationConnection {
    if (!this.refreshable) {
      throw new InconsistentStateError(
        'integration connection',
        'cannot be refreshed, so it cannot be claimed for refresh',
      );
    }

    if (this.isClaimedAt(now)) {
      throw new RefreshClaimedError(this.integration.value);
    }

    return this.with({
      refreshClaim: RefreshClaim.from(now, REFRESH_LEASE_MS),
    });
  }

  // Whoever took longer than its lease has lost it, and gives back nothing of the one that refreshes now.
  refreshReleasedBy(claimed: IntegrationConnection): IntegrationConnection {
    return this.isHeldBy(claimed) ? this.with({ refreshClaim: null }) : this;
  }

  // The host that stops a call to this server, as the owner did not agree to it. A token that is over also needs the address that refreshes it.
  hostNotAgreed(
    named: TokenDestinations,
    server: string | null,
    at: Date,
  ): string | null {
    const agreed = this.state.agreed ?? TokenDestinations.nowhere();
    const refused = server === null ? null : agreed.hostRefusedAt(server);

    if (refused !== null) {
      return refused;
    }

    return this.isOverAt(at) && named.tokenUrl !== null
      ? agreed.hostRefusedForRefresh(named.tokenUrl)
      : null;
  }

  refreshedWith(tokens: OAuthTokens, tokenUrl: string): IntegrationConnection {
    return this.with({
      // The first refresh at a server that is discovered settles the address.
      agreed: this.state.agreed?.refreshingAt(tokenUrl) ?? null,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken ?? this.state.refreshToken,
      expiresAt: tokens.expiresAt,
      scopes: tokens.scopes,
      linkedAccount: tokens.linkedAccount ?? this.state.linkedAccount,
      refreshFailedAt: null,
      refreshClaim: null,
    });
  }

  // A refusal of the service counts for the one that holds the refresh. That of an earlier one counts only if nobody else refreshes now, and nobody did since.
  refreshFailedFor(
    claimed: IntegrationConnection,
    at: Date,
  ): IntegrationConnection {
    const counts =
      this.isHeldBy(claimed) ||
      (this.hasToken(claimed.accessToken) && !this.isClaimedAt(at));

    if (!counts) {
      return this;
    }

    return this.with({
      refreshFailedAt: this.state.refreshFailedAt ?? at,
      refreshClaim: null,
    });
  }

  equals(other: IntegrationConnection): boolean {
    return (
      this.teamId.equals(other.teamId) &&
      this.integration.equals(other.integration) &&
      this.owner.equals(other.owner)
    );
  }

  // A claim is known by its time, so one of the same moment is told apart by the token it is for.
  private isHeldBy(claimed: IntegrationConnection): boolean {
    const { refreshClaim } = this.state;

    return (
      refreshClaim !== null &&
      claimed.refreshClaim?.equals(refreshClaim) === true &&
      this.hasToken(claimed.accessToken)
    );
  }

  private connected(): IntegrationConnected {
    return new IntegrationConnected(
      this.workspaceId,
      this.teamId,
      this.integration,
      this.owner,
      this.linkedAccount,
    );
  }

  private with(changes: Partial<State>): IntegrationConnection {
    const next = new IntegrationConnection(
      { ...this.state, ...changes },
      this.storedSince,
    );

    next.inheritEvents(this);

    return next;
  }
}

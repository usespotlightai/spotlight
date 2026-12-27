import { SlackConnected } from '@integrations/domain/events/slack-connected.event';
import { SlackDisconnected } from '@integrations/domain/events/slack-disconnected.event';
import { OtherSlackWorkspaceError } from '@integrations/domain/exceptions/other-slack-workspace.error';
import { SlackDisconnectingError } from '@integrations/domain/exceptions/slack-disconnecting.error';
import type { AccessToken } from '@integrations/domain/value-objects/access-token.vo';
import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

interface State {
  readonly workspaceId: WorkspaceId;
  readonly slackTeamId: string;
  readonly slackTeamName: string;
  readonly token: AccessToken;
  readonly connectedBy: UserId;
  readonly connectedAt: Date;
  // Set while the apps of its agents are deleted, which needs its token.
  readonly disconnectedAt: Date | null;
  readonly version: number;
}

export interface SlackSignIn {
  readonly slackTeamId: string;
  readonly slackTeamName: string;
  readonly token: AccessToken;
  readonly by: UserId;
  readonly at: Date;
}

/** The Slack workspace in which the agents of a workspace have their apps. */
export class SlackConnection extends EventRecorder {
  private constructor(private readonly state: State) {
    super();
  }

  static connect(
    workspaceId: WorkspaceId,
    { by, at, ...signedIn }: SlackSignIn,
  ): SlackConnection {
    const connection = new SlackConnection({
      ...signedIn,
      workspaceId,
      connectedBy: by,
      connectedAt: at,
      disconnectedAt: null,
      version: 0,
    });

    connection.record(new SlackConnected(workspaceId));

    return connection;
  }

  static rehydrate(input: State): SlackConnection {
    if (input.version < 1) {
      throw new InconsistentStateError(
        'slack connection',
        'was stored without a version',
      );
    }

    return new SlackConnection(input);
  }

  get workspaceId(): WorkspaceId {
    return this.state.workspaceId;
  }

  get slackTeamId(): string {
    return this.state.slackTeamId;
  }

  get slackTeamName(): string {
    return this.state.slackTeamName;
  }

  get token(): AccessToken {
    return this.state.token;
  }

  get connectedBy(): UserId {
    return this.state.connectedBy;
  }

  get connectedAt(): Date {
    return this.state.connectedAt;
  }

  get disconnectedAt(): Date | null {
    return this.state.disconnectedAt;
  }

  get version(): number {
    return this.state.version;
  }

  get isNew(): boolean {
    return this.state.version === 0;
  }

  get isActive(): boolean {
    return this.state.disconnectedAt === null;
  }

  // The apps of the agents live in one Slack workspace, so it stays with that one.
  reconnected({ by, at, ...signedIn }: SlackSignIn): SlackConnection {
    if (!this.isActive) {
      throw new SlackDisconnectingError();
    }

    if (signedIn.slackTeamId !== this.slackTeamId) {
      throw new OtherSlackWorkspaceError(this.slackTeamName);
    }

    const next = this.with({ ...signedIn, connectedBy: by, connectedAt: at });
    next.record(new SlackConnected(this.workspaceId));

    return next;
  }

  // Asked for again, it tells it again, so that apps that could not be deleted are tried once more.
  disconnected(at: Date): SlackConnection {
    const next = this.with({ disconnectedAt: this.disconnectedAt ?? at });
    next.record(new SlackDisconnected(this.workspaceId));

    return next;
  }

  equals(other: SlackConnection): boolean {
    return this.workspaceId.equals(other.workspaceId);
  }

  private with(change: Partial<State>): SlackConnection {
    const next = new SlackConnection({ ...this.state, ...change });
    next.inheritEvents(this);

    return next;
  }
}

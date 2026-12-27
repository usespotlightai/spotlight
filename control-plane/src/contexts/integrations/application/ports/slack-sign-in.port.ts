import type { AccessToken } from '@integrations/domain/value-objects/access-token.vo';
import type { SlackAppCredentials } from '@integrations/domain/value-objects/slack-app-credentials.vo';
import type { SlackBot } from '@integrations/domain/value-objects/slack-bot.vo';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const SLACK_SIGN_IN = Symbol('SLACK_SIGN_IN');

export interface SlackIntent {
  readonly workspaceId: WorkspaceId;
  readonly by: UserId;
  // The agent whose app is installed. Null to connect the workspace.
  readonly agentId: AgentId | null;
}

export interface SlackSignInStart {
  readonly url: string;
  readonly nonce: string;
  readonly expiresAt: Date;
}

export interface SlackManagerGrant {
  readonly token: AccessToken;
  readonly slackTeamId: string;
  readonly slackTeamName: string;
}

export interface SlackAppGrant {
  readonly appId: string;
  readonly slackTeamId: string;
  readonly bot: SlackBot;
}

/** The pages of Slack on which a person says yes. */
export interface SlackSignInPort {
  // Whether this deployment has an app that may make the apps of agents.
  readonly available: boolean;

  toConnect(intent: Omit<SlackIntent, 'agentId'>): SlackSignInStart;

  toInstall(intent: SlackIntent, installUrl: string): SlackSignInStart;

  // Null unless the same person comes back in the same browser, in time and for the first time.
  returned(input: {
    readonly state: string;
    readonly nonce: string;
    readonly viewer: UserId;
  }): Promise<SlackIntent | null>;

  // Null when Slack refuses the code.
  connected(code: string): Promise<SlackManagerGrant | null>;

  installed(
    code: string,
    credentials: SlackAppCredentials,
  ): Promise<SlackAppGrant | null>;
}

import { SlackAppBeingChangedError } from '@integrations/domain/exceptions/slack-app-being-changed.error';
import { SlackAppBeingCreatedError } from '@integrations/domain/exceptions/slack-app-being-created.error';
import type { SlackAppCredentials } from '@integrations/domain/value-objects/slack-app-credentials.vo';
import type { SlackAppPicture } from '@integrations/domain/value-objects/slack-app-picture.vo';
import type { SlackBot } from '@integrations/domain/value-objects/slack-bot.vo';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const CLAIM_LASTS_MS = 2 * 60 * 1000;

// Longer than Slack may take for a new name and a new picture, and shorter than the tries after a failure go on.
const CHANGE_LASTS_MS = 60 * 1000;

// Creating: Slack has no app yet. Waiting: a person has to install it in Slack. Ready: it hears and speaks.
export type AgentSlackAppStatus = 'creating' | 'waiting' | 'ready';

interface State {
  readonly agentId: AgentId;
  readonly workspaceId: WorkspaceId;
  readonly slackTeamId: string;
  // As Slack shows it.
  readonly name: string;
  // Null until Slack took one.
  readonly picture: SlackAppPicture | null;
  // Since when somebody creates or changes it at Slack, so that two never do. While it is set, nobody knows what Slack shows.
  readonly claimedAt: Date | null;
  readonly credentials: SlackAppCredentials | null;
  readonly bot: SlackBot | null;
  readonly installUrl: string | null;
  // When somebody took it out of Slack there. Only a person puts it back.
  readonly removedAt: Date | null;
  readonly version: number;
}

/** The app that an agent has in Slack, so that people can tag it there by its own name. */
export class AgentSlackApp {
  private constructor(private readonly state: State) {}

  static claim(input: {
    readonly agentId: AgentId;
    readonly workspaceId: WorkspaceId;
    readonly slackTeamId: string;
    readonly name: string;
    readonly at: Date;
  }): AgentSlackApp {
    const { at, ...agent } = input;

    return new AgentSlackApp({
      ...agent,
      picture: null,
      claimedAt: at,
      credentials: null,
      bot: null,
      installUrl: null,
      removedAt: null,
      version: 0,
    });
  }

  static rehydrate(input: State): AgentSlackApp {
    if (input.version < 1) {
      throw new InconsistentStateError(
        'slack app of an agent',
        'was stored without a version',
      );
    }

    if (input.bot && !input.credentials) {
      throw new InconsistentStateError(
        'slack app of an agent',
        'was installed before it was created',
      );
    }

    return new AgentSlackApp(input);
  }

  get agentId(): AgentId {
    return this.state.agentId;
  }

  get workspaceId(): WorkspaceId {
    return this.state.workspaceId;
  }

  get slackTeamId(): string {
    return this.state.slackTeamId;
  }

  get name(): string {
    return this.state.name;
  }

  get picture(): SlackAppPicture | null {
    return this.state.picture;
  }

  get claimedAt(): Date | null {
    return this.state.claimedAt;
  }

  get credentials(): SlackAppCredentials | null {
    return this.state.credentials;
  }

  get bot(): SlackBot | null {
    return this.state.bot;
  }

  get installUrl(): string | null {
    return this.state.installUrl;
  }

  get removedAt(): Date | null {
    return this.state.removedAt;
  }

  get version(): number {
    return this.state.version;
  }

  get isNew(): boolean {
    return this.state.version === 0;
  }

  get status(): AgentSlackAppStatus {
    if (this.state.bot) {
      return 'ready';
    }

    return this.state.credentials ? 'waiting' : 'creating';
  }

  // Whether Spotlight may install it without a person who asks for it.
  get installsItself(): boolean {
    return this.status === 'waiting' && this.state.removedAt === null;
  }

  claimedAgain(name: string, at: Date): AgentSlackApp {
    const { claimedAt } = this.state;

    if (
      this.state.credentials ||
      (claimedAt && at.getTime() - claimedAt.getTime() < CLAIM_LASTS_MS)
    ) {
      throw new SlackAppBeingCreatedError(this.agentId.value);
    }

    return this.with({ name, claimedAt: at });
  }

  // Slack did nothing, so the next try can start at once.
  released(): AgentSlackApp {
    return this.with({ claimedAt: null });
  }

  created(credentials: SlackAppCredentials): AgentSlackApp {
    if (this.state.credentials) {
      throw new InconsistentStateError(
        'slack app of an agent',
        'was created twice',
      );
    }

    return this.with({ credentials, claimedAt: null });
  }

  installed(bot: SlackBot): AgentSlackApp {
    if (!this.state.credentials) {
      throw new InconsistentStateError(
        'slack app of an agent',
        'was installed before it was created',
      );
    }

    return this.with({ bot, installUrl: null, removedAt: null });
  }

  // Slack wants a person to install it, at this address where it gives one.
  waiting(installUrl: string | null): AgentSlackApp {
    return this.with({ bot: null, installUrl, removedAt: null });
  }

  // Somebody took it out of Slack there.
  removedAtSlack(at: Date): AgentSlackApp {
    return this.state.bot
      ? this.with({ bot: null, installUrl: null, removedAt: at })
      : this;
  }

  // Whether Slack surely shows this name and this picture.
  shows(name: string, picture: SlackAppPicture): boolean {
    return (
      this.state.claimedAt === null &&
      this.state.name === name &&
      (this.state.picture?.equals(picture) ?? false)
    );
  }

  // Itself, unless somebody changes it at Slack now.
  freeToChange(at: Date): AgentSlackApp {
    const { claimedAt } = this.state;

    if (claimedAt && at.getTime() - claimedAt.getTime() < CHANGE_LASTS_MS) {
      throw new SlackAppBeingChangedError(this.agentId.value);
    }

    return this;
  }

  claimedToChange(at: Date): AgentSlackApp {
    if (!this.state.credentials) {
      throw new InconsistentStateError(
        'slack app of an agent',
        'was changed before it was created',
      );
    }

    return this.freeToChange(at).with({ claimedAt: at });
  }

  renamed(name: string): AgentSlackApp {
    return this.with({ name });
  }

  // Null where Slack took none.
  changed(picture: SlackAppPicture | null): AgentSlackApp {
    return this.with({ picture, claimedAt: null });
  }

  equals(other: AgentSlackApp): boolean {
    return this.agentId.equals(other.agentId);
  }

  private with(change: Partial<State>): AgentSlackApp {
    return new AgentSlackApp({ ...this.state, ...change });
  }
}

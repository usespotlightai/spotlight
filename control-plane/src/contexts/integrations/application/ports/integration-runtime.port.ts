import type {
  DeclaredTool,
  ToolCallInputs,
} from '@integrations/application/dto/declared-tool.dto';
import type { DefinedIntegration } from '@integrations/application/ports/defined-integrations.port';
import type { LookupCalling } from '@integrations/application/ports/lookup-calls.port';
import type { TaskView } from '@integrations/application/ports/tasks-for-hooks.port';
import type { UnansweredExpression } from '@integrations/application/ports/webhook-provider.port';
import type { ConnectionOwner } from '@integrations/domain/value-objects/connection-owner.vo';
import type { ConnectionToken } from '@integrations/domain/value-objects/connection-token.vo';
import type { CallFailureFact } from '@integrations/domain/value-objects/hook-failure.vo';
import type { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import type { Integration } from '@integrations/domain/value-objects/integration.vo';
import type { MeteredUsage } from '@integrations/domain/value-objects/metered-usage.vo';
import type { OAuthTokens } from '@integrations/domain/value-objects/oauth-tokens.vo';
import type { OAuth2ClientId } from '@integrations/domain/value-objects/oauth2-client-id.vo';
import type { OfferedTools } from '@integrations/domain/value-objects/offered-tools.vo';
import type { ProvidedTool } from '@integrations/domain/value-objects/provided-tool.vo';
import type { RefreshToken } from '@integrations/domain/value-objects/refresh-token.vo';
import type { TokenDestinations } from '@integrations/domain/value-objects/token-destinations.vo';
import type { ToolName } from '@integrations/domain/value-objects/tool-name.vo';
import type { InjectedSecrets } from '@secrets/application/contracts/injected-secrets.contract';
import type { VerifyingSecret } from '@secrets/application/contracts/verifying-secret.contract';
import type { SecretName } from '@shared-kernel/domain/value-objects/secret-name.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type {
  Happened,
  TaskMark,
} from '@work/application/contracts/happenings.contract';

export interface NoticeFileView {
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly size: number;
}

export const INTEGRATION_RUNTIME = Symbol('INTEGRATION_RUNTIME');

export interface Credentials {
  injectedFor(
    url: string,
    secrets: readonly SecretName[],
  ): Promise<InjectedSecrets>;

  standInsFor(
    url: string,
    secrets: readonly SecretName[],
  ): Promise<InjectedSecrets>;
}

export interface SigningSecrets {
  named(secret: SecretName): Promise<VerifyingSecret>;
}

export interface ActiveConnection {
  readonly token: ConnectionToken;
  readonly owner: ConnectionOwner;
  readonly linkedAccount: string | null;
  unauthorized(token: ConnectionToken): Promise<ConnectionToken | null>;
}

export interface CallAuth {
  workspace(): Promise<WorkspaceId>;
  readonly connection: ActiveConnection | null;
  readonly credentials: Credentials;
}

export interface ServiceError {
  readonly status: number;
  readonly output: string;
}

export type ToolOutput =
  | null
  | boolean
  | number
  | string
  | readonly ToolOutput[]
  | { readonly [field: string]: ToolOutput };

export const isToolOutput = (value: unknown): value is ToolOutput => {
  if (
    value === null ||
    typeof value === 'boolean' ||
    typeof value === 'number' ||
    typeof value === 'string'
  ) {
    return true;
  }

  if (Array.isArray(value)) {
    return value.every(isToolOutput);
  }

  return typeof value === 'object' && Object.values(value).every(isToolOutput);
};

/** An event of a poll of which not all was read. */
export interface EventNotRead {
  readonly event: string;
  readonly location: string;
  readonly reason: string;
  /** Whether a later poll reads the rest. */
  readonly later: boolean;
}

export type PollResult =
  | {
      readonly kind: 'read';
      readonly cursor: string | null;
      readonly happenings: readonly Happened[];
      readonly handled: readonly string[];
      readonly unread: number;
      readonly notRead: readonly EventNotRead[];
      readonly unanswered: readonly UnansweredExpression[];
      /** Whether the expression of the cursor is among them. */
      readonly cursorUnanswered: boolean;
    }
  | { readonly kind: 'failed'; readonly error: ServiceError };

export type ActionResult =
  | { readonly kind: 'done' }
  | { readonly kind: 'failed'; readonly error: ServiceError }
  | { readonly kind: 'nothing-to-do' };

export interface TaskPayload {
  readonly kind: 'task';
  readonly task: TaskView;
  readonly ask: {
    readonly body: string;
    readonly link: string | null;
    readonly station: string;
    readonly attachments: readonly NoticeFileView[];
  };
  // What a named agent said. Empty for every other event.
  readonly said: { readonly agent: string; readonly body: string };
}

interface ProposalView {
  readonly number: number;
  readonly title: string;
  readonly line: string | null;
  readonly station: string | null;
}

export interface ChatPayload {
  readonly kind: 'chat';
  readonly chat: {
    readonly marks: Readonly<Record<string, string>>;
    // The named agent that speaks.
    readonly agent: { readonly id: string; readonly name: string } | null;
  };
  readonly reply: {
    readonly body: string;
    readonly link: string | null;
    readonly proposals: readonly ProposalView[];
  };
}

export interface InboxRequestPayload {
  readonly kind: 'inbox-request';
  readonly task: TaskView;
  readonly request: {
    readonly form: string;
    readonly link: string | null;
  };
}

export interface TeamNoticePayload {
  readonly kind: 'notice';
  readonly notice: {
    readonly form: string;
    readonly headline: string;
    readonly points: readonly string[];
    readonly link: string | null;
    readonly externalLink: {
      readonly url: string;
      readonly label: string;
    } | null;
  };
}

export type PostPayload =
  | TaskPayload
  | ChatPayload
  | InboxRequestPayload
  | TeamNoticePayload;

export type PostResult =
  | { readonly kind: 'posted'; readonly marks: readonly TaskMark[] }
  | { readonly kind: 'unaddressed' }
  | {
      readonly kind: 'failed';
      readonly error: ServiceError;
      readonly target: Readonly<Record<string, string>>;
    };

export type RefreshResult =
  | {
      readonly kind: 'refreshed';
      readonly tokens: OAuthTokens;
      readonly tokenUrl: string;
    }
  | { readonly kind: 'failed' }
  // There is none that may be used at the addresses of the integration now.
  | { readonly kind: 'no-client' }
  | { readonly kind: 'other-client' }
  | { readonly kind: 'other-token-url' }
  // The server that the owner agreed to names another token address now, and the agreed one did not refresh the token. The answer can be wrong, so the owner is asked only once the token is over.
  | { readonly kind: 'moved-token-url' }
  | { readonly kind: 'not-refreshable' };

export interface ToolAnswer {
  readonly output: ToolOutput;
  readonly usage: MeteredUsage | null;
}

export type CallAttempt =
  | ({ readonly kind: 'answered' } & ToolAnswer)
  | {
      readonly kind: 'timed-out';
      readonly late: Promise<MeteredUsage | null>;
    }
  | {
      readonly kind: 'failed';
      readonly fact: CallFailureFact;
      readonly usage: MeteredUsage | null;
    };

export interface ResolvedTool {
  readonly integration: Integration;
  readonly provided: ProvidedTool;
  readonly declared: DeclaredTool;
  readonly injectedSecrets: readonly SecretName[];
  // The server that gets the token of the connection, where the definition writes it out.
  readonly tokenGoesTo: string | null;
  defaultFor(input: string): unknown;
  effectKey(inputs: ToolCallInputs): string | null;
  attempt(
    inputs: ToolCallInputs,
    callAuth: CallAuth,
    withinMs: number | null,
  ): Promise<CallAttempt>;
}

export interface IntegrationRuntimePort {
  integrations(
    definitions: readonly DefinedIntegration[],
  ): readonly Integration[];

  offered(definitions: readonly DefinedIntegration[]): readonly OfferedTools[];

  poll(
    definitions: readonly DefinedIntegration[],
    integration: Integration,
    cursor: string | null,
    handled: ReadonlySet<string>,
    callAuth: CallAuth,
    calling: LookupCalling,
  ): Promise<PollResult>;

  runSchedule(
    definitions: readonly DefinedIntegration[],
    integration: Integration,
    callAuth: CallAuth,
  ): Promise<ActionResult>;

  post(
    definitions: readonly DefinedIntegration[],
    integration: Integration,
    event: string,
    payload: PostPayload,
    callAuth: CallAuth,
  ): Promise<readonly PostResult[]>;

  tool(
    definitions: readonly DefinedIntegration[],
    tool: ToolName,
    task: TaskView,
  ): Promise<ResolvedTool | null>;

  // For an agent that works on no task. A default that a tool takes from its task is left out.
  toolWithoutTask(
    definitions: readonly DefinedIntegration[],
    tool: ToolName,
    teamId: TeamId,
  ): Promise<ResolvedTool | null>;

  lookupTool(
    definitions: readonly DefinedIntegration[],
    tool: ToolName,
    teamId: TeamId,
  ): Promise<ResolvedTool | null>;

  refresh(
    definitions: readonly DefinedIntegration[],
    owner: { readonly teamId: TeamId; readonly workspaceId: WorkspaceId },
    integration: IntegrationKey,
    refreshToken: RefreshToken,
    madeThrough: (client: OAuth2ClientId) => boolean,
    agreed: TokenDestinations,
  ): Promise<RefreshResult>;
}

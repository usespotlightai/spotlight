import { HookCreated } from '@integrations/domain/events/hook-created.event';
import { HookDeleted } from '@integrations/domain/events/hook-deleted.event';
import { HookUpdated } from '@integrations/domain/events/hook-updated.event';
import { IntegrationConnected } from '@integrations/domain/events/integration-connected.event';
import { IntegrationCreated } from '@integrations/domain/events/integration-created.event';
import { IntegrationDeleted } from '@integrations/domain/events/integration-deleted.event';
import { IntegrationSpecRefreshed } from '@integrations/domain/events/integration-spec-refreshed.event';
import { IntegrationUpdated } from '@integrations/domain/events/integration-updated.event';
import { SlackConnected } from '@integrations/domain/events/slack-connected.event';
import { SlackDisconnected } from '@integrations/domain/events/slack-disconnected.event';
import { Action } from '@integrations/domain/value-objects/action.vo';
import { ActsAs } from '@integrations/domain/value-objects/acts-as.vo';
import { ApiSpec } from '@integrations/domain/value-objects/api-spec.vo';
import { ApprovalNeeded } from '@integrations/domain/value-objects/approval-needed.vo';
import { AuthorizationServer } from '@integrations/domain/value-objects/authorization-server.vo';
import { Binding } from '@integrations/domain/value-objects/binding.vo';
import { CallbackNote } from '@integrations/domain/value-objects/callback-note.vo';
import { CausalChain } from '@integrations/domain/value-objects/causal-chain.vo';
import { ConnectionMissing } from '@integrations/domain/value-objects/connection-missing.vo';
import { ConnectionOwner } from '@integrations/domain/value-objects/connection-owner.vo';
import { ContentHash } from '@integrations/domain/value-objects/content-hash.vo';
import { CronExpression } from '@integrations/domain/value-objects/cron-expression.vo';
import { DeclaredHappening } from '@integrations/domain/value-objects/declared-happening.vo';
import { DefinedActions } from '@integrations/domain/value-objects/defined-actions.vo';
import { DefinitionDocument } from '@integrations/domain/value-objects/definition-document.vo';
import { DeliveryFailure } from '@integrations/domain/value-objects/delivery-failure.vo';
import { HappeningName } from '@integrations/domain/value-objects/happening-name.vo';
import { HookAddress } from '@integrations/domain/value-objects/hook-address.vo';
import { HookBrief } from '@integrations/domain/value-objects/hook-brief.vo';
import { HookDecision } from '@integrations/domain/value-objects/hook-decision.vo';
import { HookDefinitionId } from '@integrations/domain/value-objects/hook-definition-id.vo';
import { HookEventFacts } from '@integrations/domain/value-objects/hook-event-facts.vo';
import { HookEvent } from '@integrations/domain/value-objects/hook-event.vo';
import { HookFailure } from '@integrations/domain/value-objects/hook-failure.vo';
import { HookFiringId } from '@integrations/domain/value-objects/hook-firing-id.vo';
import { HookKey } from '@integrations/domain/value-objects/hook-key.vo';
import { HookMatch } from '@integrations/domain/value-objects/hook-match.vo';
import { HookOccurrenceKey } from '@integrations/domain/value-objects/hook-occurrence-key.vo';
import { HookOccurrence } from '@integrations/domain/value-objects/hook-occurrence.vo';
import { HookReply } from '@integrations/domain/value-objects/hook-reply.vo';
import { HookStepName } from '@integrations/domain/value-objects/hook-step-name.vo';
import { Hook } from '@integrations/domain/value-objects/hook.vo';
import { InboundDeliveryId } from '@integrations/domain/value-objects/inbound-delivery-id.vo';
import { IntegrationAddress } from '@integrations/domain/value-objects/integration-address.vo';
import { IntegrationDefinitionId } from '@integrations/domain/value-objects/integration-definition-id.vo';
import { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import { IntegrationLogo } from '@integrations/domain/value-objects/integration-logo.vo';
import { Integration } from '@integrations/domain/value-objects/integration.vo';
import { MarkKind } from '@integrations/domain/value-objects/mark-kind.vo';
import { MeteredUsage } from '@integrations/domain/value-objects/metered-usage.vo';
import { OAuthScope } from '@integrations/domain/value-objects/oauth-scope.vo';
import { OAuth2ClientId } from '@integrations/domain/value-objects/oauth2-client-id.vo';
import { OAuth2Endpoint } from '@integrations/domain/value-objects/oauth2-endpoint.vo';
import { OfferedTools } from '@integrations/domain/value-objects/offered-tools.vo';
import { Opening } from '@integrations/domain/value-objects/opening.vo';
import { OperationFilter } from '@integrations/domain/value-objects/operation-filter.vo';
import { OutputShape } from '@integrations/domain/value-objects/output-shape.vo';
import { PathPattern } from '@integrations/domain/value-objects/path-pattern.vo';
import { PersonToolRule } from '@integrations/domain/value-objects/person-tool-rule.vo';
import { Poll } from '@integrations/domain/value-objects/poll.vo';
import { ProvidedTool } from '@integrations/domain/value-objects/provided-tool.vo';
import { RaisedHappening } from '@integrations/domain/value-objects/raised-happening.vo';
import { RefreshClaim } from '@integrations/domain/value-objects/refresh-claim.vo';
import { RunAttemptRef } from '@integrations/domain/value-objects/run-attempt-ref.vo';
import { Schedule } from '@integrations/domain/value-objects/schedule.vo';
import { SkippedHook } from '@integrations/domain/value-objects/skipped-hook.vo';
import { SlackAppId } from '@integrations/domain/value-objects/slack-app-id.vo';
import { SlackAppPicture } from '@integrations/domain/value-objects/slack-app-picture.vo';
import { SpecFetchResult } from '@integrations/domain/value-objects/spec-fetch-result.vo';
import { SpecOperation } from '@integrations/domain/value-objects/spec-operation.vo';
import { SpecRefreshDetail } from '@integrations/domain/value-objects/spec-refresh-detail.vo';
import { TokenDestinations } from '@integrations/domain/value-objects/token-destinations.vo';
import { ToolBacking } from '@integrations/domain/value-objects/tool-backing.vo';
import { ToolInputs } from '@integrations/domain/value-objects/tool-inputs.vo';
import { ToolName } from '@integrations/domain/value-objects/tool-name.vo';
import { ToolUses } from '@integrations/domain/value-objects/tool-uses.vo';
import { Webhook } from '@integrations/domain/value-objects/webhook.vo';

export const INTEGRATIONS_PAYLOAD_TYPES = [
  CausalChain,
  HookFailure,
  ApprovalNeeded,
  AuthorizationServer,
  Binding,
  CallbackNote,
  ConnectionOwner,
  ActsAs,
  ConnectionMissing,
  ContentHash,
  CronExpression,
  DeclaredHappening,
  Action,
  DefinedActions,
  DeliveryFailure,
  DefinitionDocument,
  SpecOperation,
  ApiSpec,
  HappeningName,
  HookAddress,
  HookDefinitionId,
  HookEvent,
  HookEventFacts,
  HookFiringId,
  RunAttemptRef,
  HookKey,
  HookMatch,
  HookOccurrence,
  Hook,
  HookReply,
  HookDecision,
  HookBrief,
  SkippedHook,
  IntegrationAddress,
  IntegrationDefinitionId,
  MarkKind,
  MeteredUsage,
  ProvidedTool,
  OperationFilter,
  Opening,
  OutputShape,
  PathPattern,
  PersonToolRule,
  Poll,
  RaisedHappening,
  RefreshClaim,
  Schedule,
  SpecRefreshDetail,
  IntegrationKey,
  IntegrationLogo,
  Integration,
  OfferedTools,
  SpecFetchResult,
  ToolBacking,
  ToolInputs,
  ToolName,
  OAuth2ClientId,
  OAuth2Endpoint,
  OAuthScope,
  HookStepName,
  HookOccurrenceKey,
  InboundDeliveryId,
  ToolUses,
  Webhook,
  HookCreated,
  HookUpdated,
  HookDeleted,
  IntegrationConnected,
  TokenDestinations,
  IntegrationCreated,
  IntegrationUpdated,
  IntegrationSpecRefreshed,
  IntegrationDeleted,
  SlackAppId,
  SlackAppPicture,
  SlackConnected,
  SlackDisconnected,
] as const;

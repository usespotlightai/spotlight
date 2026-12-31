import {
  AGENT_SPENDING,
  type AgentSpendingPort,
} from '@agents/application/ports/agent-spending.port';
import { AGENTS, type AgentsPort } from '@agents/application/ports/agents.port';
import {
  NOTEBOOKS,
  type NotebooksPort,
} from '@agents/application/ports/notebooks.port';
import { QUESTION_RUNS } from '@agents/application/ports/question-runs.port';
import {
  ROUTINES,
  type RoutinesPort,
} from '@agents/application/ports/routines.port';
import {
  WAKE_UPS,
  type WakeUpsPort,
} from '@agents/application/ports/wake-ups.port';
import {
  CATALOG,
  type CatalogPort,
} from '@catalog/application/ports/catalog.port';
import {
  CHECK_RUNS,
  type CheckRunsPort,
} from '@github/application/ports/check-runs.port';
import {
  INSTALLATION_PERMISSIONS,
  type InstallationPermissionsPort,
} from '@github/application/ports/installation-permissions.port';
import {
  PULL_REQUEST_RECONCILIATION,
  type PullRequestReconciliationPort,
} from '@github/application/ports/pull-request-reconciliation.port';
import {
  PULL_REQUEST_SUMMARIES,
  type PullRequestSummariesPort,
} from '@github/application/ports/pull-request-summaries.port';
import {
  PULL_REQUESTS,
  type PullRequestPort,
} from '@github/application/ports/pull-request.port';
import {
  REPOSITORY_CONTENTS,
  type RepositoryContentsPort,
} from '@github/application/ports/repository-contents.port';
import {
  REPOSITORY_GIT,
  type RepositoryGitPort,
} from '@github/application/ports/repository-git.port';
import {
  REPOSITORY_SETTINGS,
  type RepositorySettingsPort,
} from '@github/application/ports/repository-settings.port';
import { REVIEW_COMMENTS } from '@github/application/ports/review-comments.port';
import {
  WORKSPACE_CONNECTIONS,
  type WorkspaceConnectionsPort,
} from '@github/application/ports/workspace-connections.port';
import {
  CONFIGURATION_AS_CODE,
  type ConfigurationAsCodePort,
} from '@identity/application/ports/configuration-as-code.port';
import {
  MEMBER_DIRECTORY,
  type MemberDirectoryPort,
} from '@identity/application/ports/member-directory.port';
import {
  PERSON_READER,
  type PersonReaderPort,
} from '@identity/application/ports/person-reader.port';
import {
  SUSPENDED_MEMBERS,
  type SuspendedMembersPort,
} from '@identity/application/ports/suspended-members.port';
import {
  TEAM_DIRECTORY,
  type TeamDirectoryPort,
} from '@identity/application/ports/team-directory.port';
import {
  TEAM_JOIN_DATES,
  type TeamJoinDatesPort,
} from '@identity/application/ports/team-join-dates.port';
import {
  WORKSPACE_ACCESS,
  type WorkspaceAccessPort,
} from '@identity/application/ports/workspace-access.port';
import {
  WORKSPACE_DIRECTORY,
  type WorkspaceDirectoryPort,
} from '@identity/application/ports/workspace-directory.port';
import {
  WORKSPACE_READER,
  type WorkspaceReaderPort,
} from '@identity/application/ports/workspace-reader.port';
import { KEPT_WORKING_COPY_STORES } from '@lines/application/ports/kept-working-copy-stores.port';
import { LINES, type LinesPort } from '@lines/application/ports/lines.port';
import { STATION_DELETION_GUARD } from '@lines/application/ports/station-deletion-guard.port';
import {
  STATION_VARIANTS as LINES_STATION_VARIANTS,
  type StationVariantsPort as LinesStationVariantsPort,
} from '@lines/application/ports/station-variants.port';
import type { Provider, Type } from '@nestjs/common';
import { ENV } from '@platform/config/config.constants';
import { publicUrlOf } from '@platform/config/env';
import type { Env } from '@platform/config/env.schema';
import { bindCommandHandler } from '@platform/cqrs/bind-command-handler';
import { bindQueryHandler } from '@platform/cqrs/bind-query-handler';
import { EventProjections } from '@platform/events/event-projections';
import { EventSubscribers } from '@platform/events/event-subscribers';
import { IntegrationEventMappers } from '@platform/events/integration-event-mappers';
import { PayloadTypes } from '@platform/events/payload-types';
import { Sha256ContentHash } from '@platform/hashing/sha256-content-hash';
import { ReadinessChecks } from '@platform/health/readiness-checks';
import { API_PREFIX } from '@platform/http/routes';
import { ChangeNotices } from '@platform/live/change-notices';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { Leadership } from '@platform/redis/leadership';
import { s3ClientsOf } from '@platform/storage/s3-clients';
import {
  BASE_BUILDS,
  type BaseBuildsPort,
} from '@runners/application/ports/base-builds.port';
import { EDITOR_LEASES } from '@runners/application/ports/editor-leases.port';
import {
  HOST_OUTAGES,
  type HostOutagesPort,
} from '@runners/application/ports/host-outages.port';
import {
  RUNNER_AUTHENTICATOR,
  type RunnerAuthenticatorPort,
} from '@runners/application/ports/runner-authenticator.port';
import {
  RUNNER_LEASES,
  type RunnerLeasesPort,
} from '@runners/application/ports/runner-leases.port';
import {
  RUNNER_READINESS,
  type RunnerReadinessPort,
} from '@runners/application/ports/runner-readiness.port';
import { SANDBOX_FORWARDS } from '@runners/application/ports/sandbox-forwards.port';
import {
  SANDBOX_RETIREMENT,
  type SandboxRetirementPort,
} from '@runners/application/ports/sandbox-retirement.port';
import { SANDBOX_SERVERS } from '@runners/application/ports/sandbox-servers.port';
import { WORKING_COPY_ACCESS } from '@runners/application/ports/working-copy-access.port';
import {
  WORKING_COPY_STORES,
  type WorkingCopyStoresPort,
} from '@runners/application/ports/working-copy-stores.port';
import {
  ARCHIVE_HOLDERS,
  type ArchiveHoldersPort,
} from '@runs/application/ports/archive-holders.port';
import {
  GONE_ARCHIVE_HOLDERS,
  type GoneArchiveHoldersPort,
} from '@runs/application/ports/gone-archive-holders.port';
import {
  HARNESS_LAUNCH,
  type HarnessLaunchPort,
} from '@runs/application/ports/harness-launch.port';
import { HARNESS_TOOL_NAMES } from '@runs/application/ports/harness-tool-names.port';
import {
  RUN_CONNECTIONS,
  type RunConnectionsPort,
} from '@runs/application/ports/run-connections.port';
import {
  RUN_FACTS,
  type RunFactsPort,
} from '@runs/application/ports/run-facts.port';
import {
  RUN_FILES,
  type RunFilesPort,
} from '@runs/application/ports/run-files.port';
import {
  RUN_JOURNAL_READINGS,
  type RunJournalReadingsPort,
} from '@runs/application/ports/run-journal-readings.port';
import {
  RUN_JOURNALS,
  type RunJournalsPort,
} from '@runs/application/ports/run-journals.port';
import {
  RUN_LEASES,
  type RunLeasesPort,
} from '@runs/application/ports/run-leases.port';
import {
  RUN_REQUESTER_LABELS,
  type RunRequesterLabelsPort,
} from '@runs/application/ports/run-requester-labels.port';
import {
  RUN_START_GATES,
  type RunStartGatesPort,
} from '@runs/application/ports/run-start-gates.port';
import {
  RUN_TURNS,
  type RunTurnsPort,
} from '@runs/application/ports/run-turns.port';
import {
  RUN_USAGES,
  type RunUsageReaderPort,
} from '@runs/application/ports/run-usage-reader.port';
import {
  RUN_VIEWERS,
  type RunViewersPort,
} from '@runs/application/ports/run-viewers.port';
import { RUNS, type RunsPort } from '@runs/application/ports/runs.port';
import {
  WORKING_COPY_HANDOFFS,
  type WorkingCopyHandoffsPort,
} from '@runs/application/ports/working-copy-handoffs.port';
import {
  BOUND_SECRETS,
  type BoundSecretsPort,
} from '@secrets/application/ports/bound-secrets.port';
import {
  MODEL_KEYS,
  type ModelKeysPort,
} from '@secrets/application/ports/model-keys.port';
import {
  CLOCK,
  type ClockPort,
} from '@shared-kernel/application/ports/clock.port';
import {
  EFFECTS,
  type EffectsPort,
} from '@shared-kernel/application/ports/effects.port';
import {
  ID_GENERATOR,
  type IdGeneratorPort,
} from '@shared-kernel/application/ports/id-generator.port';
import {
  LOGGER,
  type LoggerPort,
} from '@shared-kernel/application/ports/logger.port';
import {
  TELEMETRY,
  type TelemetryPort,
} from '@shared-kernel/application/ports/telemetry.port';
import {
  TRANSACTION,
  type TransactionPort,
} from '@shared-kernel/application/ports/transaction.port';
import {
  ENTRIES_APART,
  type EntriesApartOf,
} from '@shared-kernel/application/services/entries-apart';
import { AckMessagesCommand } from '@work/application/commands/ack-messages.command';
import { AddTaskCommand } from '@work/application/commands/add-task.command';
import { AnswerConversationCommand } from '@work/application/commands/answer-conversation.command';
import {
  DeleteArtifactCommand,
  PublishArtifactCommand,
  ShareArtifactCommand,
} from '@work/application/commands/artifact.commands';
import { AskPermissionCommand } from '@work/application/commands/ask-permission.command';
import { AssignTaskCommand } from '@work/application/commands/assign-task.command';
import { BlockTaskCommand } from '@work/application/commands/block-task.command';
import { CarryBaseGitCallCommand } from '@work/application/commands/carry-base-git-call.command';
import { CarryGitCallCommand } from '@work/application/commands/carry-git-call.command';
import {
  AcceptProposalCommand,
  DecideChatApprovalCommand,
  DismissProposalCommand,
  RestoreProposalCommand,
  MarkChatReadCommand,
  ReopenChatCommand,
  ResolveChatCommand,
  SendChatMessageCommand,
  ReplyInThreadCommand,
  StartChatCommand,
  StopChatCommand,
} from '@work/application/commands/chat.commands';
import { ConnectEditorCommand } from '@work/application/commands/connect-editor.command';
import { DecideGoalCommand } from '@work/application/commands/decide-goal.command';
import {
  AcceptTaskProposalCommand,
  DismissTaskProposalCommand,
  RestoreTaskProposalCommand,
} from '@work/application/commands/decide-task-proposal.command';
import { DeleteChatsWithoutAgentCommand } from '@work/application/commands/delete-chats-without-agent.command';
import { DeleteTaskCommand } from '@work/application/commands/delete-task.command';
import { ForwardServerCommand } from '@work/application/commands/forward-server.command';
import { GrantAttachmentUploadCommand } from '@work/application/commands/grant-attachment-upload.command';
import { GrantRunAttachmentUploadCommand } from '@work/application/commands/grant-run-attachment-upload.command';
import { AcceptProposalHandler } from '@work/application/commands/handlers/accept-proposal.handler';
import { AcceptTaskProposalHandler } from '@work/application/commands/handlers/accept-task-proposal.handler';
import { AckMessagesHandler } from '@work/application/commands/handlers/ack-messages.handler';
import { AddTaskHandler } from '@work/application/commands/handlers/add-task.handler';
import { AnswerConversationHandler } from '@work/application/commands/handlers/answer-conversation.handler';
import { AskPermissionHandler } from '@work/application/commands/handlers/ask-permission.handler';
import { AssignTaskHandler } from '@work/application/commands/handlers/assign-task.handler';
import { BlockTaskHandler } from '@work/application/commands/handlers/block-task.handler';
import { CarryBaseGitCallHandler } from '@work/application/commands/handlers/carry-base-git-call.handler';
import { CarryGitCallHandler } from '@work/application/commands/handlers/carry-git-call.handler';
import { ConnectEditorHandler } from '@work/application/commands/handlers/connect-editor.handler';
import { DecideChatApprovalHandler } from '@work/application/commands/handlers/decide-chat-approval.handler';
import { DecideGoalHandler } from '@work/application/commands/handlers/decide-goal.handler';
import { DeleteArtifactHandler } from '@work/application/commands/handlers/delete-artifact.handler';
import { DeleteChatsWithoutAgentHandler } from '@work/application/commands/handlers/delete-chats-without-agent.handler';
import { DeleteTaskHandler } from '@work/application/commands/handlers/delete-task.handler';
import { DismissProposalHandler } from '@work/application/commands/handlers/dismiss-proposal.handler';
import { DismissTaskProposalHandler } from '@work/application/commands/handlers/dismiss-task-proposal.handler';
import { ForwardServerHandler } from '@work/application/commands/handlers/forward-server.handler';
import { GrantAttachmentUploadHandler } from '@work/application/commands/handlers/grant-attachment-upload.handler';
import { GrantRunAttachmentUploadHandler } from '@work/application/commands/handlers/grant-run-attachment-upload.handler';
import { KeepTaskDraftHandler } from '@work/application/commands/handlers/keep-task-draft.handler';
import { MarkChatReadHandler } from '@work/application/commands/handlers/mark-chat-read.handler';
import { MarkConversationReadHandler } from '@work/application/commands/handlers/mark-conversation-read.handler';
import { MarkInboxRequestReadHandler } from '@work/application/commands/handlers/mark-inbox-request-read.handler';
import { MoveTaskHandler } from '@work/application/commands/handlers/move-task.handler';
import { PublishArtifactHandler } from '@work/application/commands/handlers/publish-artifact.handler';
import { ReopenChatHandler } from '@work/application/commands/handlers/reopen-chat.handler';
import { ReopenConversationHandler } from '@work/application/commands/handlers/reopen-conversation.handler';
import { ReopenInboxRequestHandler } from '@work/application/commands/handlers/reopen-inbox-request.handler';
import { ReopenNoticeHandler } from '@work/application/commands/handlers/reopen-notice.handler';
import { ReplyInThreadHandler } from '@work/application/commands/handlers/reply-in-thread.handler';
import { ReplyToReviewCommentHandler } from '@work/application/commands/handlers/reply-to-review-comment.handler';
import { ResolveChatHandler } from '@work/application/commands/handlers/resolve-chat.handler';
import { ResolveConversationHandler } from '@work/application/commands/handlers/resolve-conversation.handler';
import { ResolveInboxRequestHandler } from '@work/application/commands/handlers/resolve-inbox-request.handler';
import { ResolveNoticeHandler } from '@work/application/commands/handlers/resolve-notice.handler';
import { RestoreProposalHandler } from '@work/application/commands/handlers/restore-proposal.handler';
import { RestoreTaskProposalHandler } from '@work/application/commands/handlers/restore-task-proposal.handler';
import { ResumeLineHandler } from '@work/application/commands/handlers/resume-line.handler';
import { SendChatMessageHandler } from '@work/application/commands/handlers/send-chat-message.handler';
import { SendMessageHandler } from '@work/application/commands/handlers/send-message.handler';
import { SendTaskMessageHandler } from '@work/application/commands/handlers/send-task-message.handler';
import { ShareArtifactHandler } from '@work/application/commands/handlers/share-artifact.handler';
import { StartChatHandler } from '@work/application/commands/handlers/start-chat.handler';
import { StartServerHandler } from '@work/application/commands/handlers/start-server.handler';
import { StartTaskOverHandler } from '@work/application/commands/handlers/start-task-over.handler';
import { StartTaskRunHandler } from '@work/application/commands/handlers/start-task-run.handler';
import { StopChatHandler } from '@work/application/commands/handlers/stop-chat.handler';
import { StopRunHandler } from '@work/application/commands/handlers/stop-run.handler';
import { TellPushFilesHandler } from '@work/application/commands/handlers/tell-push-files.handler';
import { UseToolHandler } from '@work/application/commands/handlers/use-tool.handler';
import { KeepTaskDraftCommand } from '@work/application/commands/keep-task-draft.command';
import { MarkConversationReadCommand } from '@work/application/commands/mark-conversation-read.command';
import { MarkInboxRequestReadCommand } from '@work/application/commands/mark-inbox-request-read.command';
import { MoveTaskCommand } from '@work/application/commands/move-task.command';
import { ReopenConversationCommand } from '@work/application/commands/reopen-conversation.command';
import { ReopenInboxRequestCommand } from '@work/application/commands/reopen-inbox-request.command';
import { ReopenNoticeCommand } from '@work/application/commands/reopen-notice.command';
import { ReplyToReviewCommentCommand } from '@work/application/commands/reply-to-review-comment.command';
import { ResolveConversationCommand } from '@work/application/commands/resolve-conversation.command';
import { ResolveInboxRequestCommand } from '@work/application/commands/resolve-inbox-request.command';
import { ResolveNoticeCommand } from '@work/application/commands/resolve-notice.command';
import { ResumeLineCommand } from '@work/application/commands/resume-line.command';
import { SendMessageCommand } from '@work/application/commands/send-message.command';
import { SendTaskMessageCommand } from '@work/application/commands/send-task-message.command';
import { StartServerCommand } from '@work/application/commands/start-server.command';
import { StartTaskOverCommand } from '@work/application/commands/start-task-over.command';
import { StartTaskRunCommand } from '@work/application/commands/start-task-run.command';
import { StopRunCommand } from '@work/application/commands/stop-run.command';
import { TellPushFilesCommand } from '@work/application/commands/tell-push-files.command';
import { UseToolCommand } from '@work/application/commands/use-tool.command';
import { CancelDetachedRun } from '@work/application/events/handlers/cancel-detached-run.handler';
import { ChatOutcomes } from '@work/application/events/handlers/chat-outcomes.handler';
import { CreateTaskFromProposal } from '@work/application/events/handlers/create-task-from-proposal.handler';
import { DeleteTaskDraft } from '@work/application/events/handlers/delete-task-draft.handler';
import { DeleteTaskInboxRequests } from '@work/application/events/handlers/delete-task-inbox-requests.handler';
import { DeleteTaskProposals } from '@work/application/events/handlers/delete-task-proposals.handler';
import { DeleteTeamChats } from '@work/application/events/handlers/delete-team-chats.handler';
import { DiscardArtifactFiles } from '@work/application/events/handlers/discard-artifact-files.handler';
import { DispatchRunEndings } from '@work/application/events/handlers/dispatch-run-endings.handler';
import { DropUnorderedRun } from '@work/application/events/handlers/drop-unordered-run.handler';
import { EnqueueOrderedRun } from '@work/application/events/handlers/enqueue-ordered-run.handler';
import { FollowGoals } from '@work/application/events/handlers/follow-goals.handler';
import { HandOver } from '@work/application/events/handlers/hand-over.handler';
import { KeepAgentWords } from '@work/application/events/handlers/keep-agent-words.handler';
import { LetGoArchivesOfDeletedWork } from '@work/application/events/handlers/let-go-archives-of-deleted-work.handler';
import { LetGoArtifacts } from '@work/application/events/handlers/let-go-artifacts.handler';
import { NotifyChannel } from '@work/application/events/handlers/notify-channel.handler';
import { NotifyOutsideToolsOfNotices } from '@work/application/events/handlers/notify-outside-tools-of-notices.handler';
import { NotifyOutsideTools } from '@work/application/events/handlers/notify-outside-tools.handler';
import { OrderChatRun } from '@work/application/events/handlers/order-chat-run.handler';
import { OrderTaskRun } from '@work/application/events/handlers/order-task-run.handler';
import { PassOnTasksOfDeletedAgent } from '@work/application/events/handlers/pass-on-tasks-of-deleted-agent.handler';
import { ProjectLineStations } from '@work/application/events/handlers/project-line-stations.handler';
import { ReleaseBlockedTasks } from '@work/application/events/handlers/release-blocked-tasks.handler';
import { ReleaseTakenMarks } from '@work/application/events/handlers/release-taken-marks.handler';
import { RetargetStackedTasks } from '@work/application/events/handlers/retarget-stacked-tasks.handler';
import { RetireChatSandbox } from '@work/application/events/handlers/retire-chat-sandbox.handler';
import { RetireTaskSandbox } from '@work/application/events/handlers/retire-task-sandbox.handler';
import { TakeUpAnsweredRun } from '@work/application/events/handlers/take-up-answered-run.handler';
import { TaskProposalInbox } from '@work/application/events/handlers/task-proposal-inbox.handler';
import { TellAdminsOfHostOutages } from '@work/application/events/handlers/tell-admins-of-host-outages.handler';
import { TellChatOfTaskEnding } from '@work/application/events/handlers/tell-chat-of-task-ending.handler';
import { TellChatOfTask } from '@work/application/events/handlers/tell-chat-of-task.handler';
import { TrackTaskPullRequests } from '@work/application/events/handlers/track-task-pull-requests.handler';
import { WelcomeTeam } from '@work/application/events/handlers/welcome-team.handler';
import { WORK_EVENT_MAPPERS } from '@work/application/integration-events/work.event-mappers';
import type { AgentCausedTasksPort } from '@work/application/ports/agent-caused-tasks.port';
import { AGENT_PRESENCE_READER } from '@work/application/ports/agent-presence-reader.port';
import {
  AGENT_TASKS_READER,
  type AgentTasksReaderPort,
} from '@work/application/ports/agent-tasks-reader.port';
import {
  ARTIFACT_FILES,
  type ArtifactFilesPort,
} from '@work/application/ports/artifact-files.port';
import { ARTIFACT_LINKS } from '@work/application/ports/artifact-links.port';
import {
  ARTIFACT_READER,
  type ArtifactReaderPort,
} from '@work/application/ports/artifact-reader.port';
import {
  ATTACHMENT_READER,
  type AttachmentReaderPort,
} from '@work/application/ports/attachment-reader.port';
import {
  ATTACHMENT_STORE,
  type AttachmentStorePort,
} from '@work/application/ports/attachment-store.port';
import {
  BASE_BUILD_FETCHES,
  type BaseBuildFetchesPort,
} from '@work/application/ports/base-build-fetches.port';
import { BOARD_CHANGES } from '@work/application/ports/board-changes.port';
import {
  BUILT_IN_SKILLS,
  type BuiltInSkillsPort,
} from '@work/application/ports/built-in-skills.port';
import {
  BUILT_IN_TOOL_USES,
  type BuiltInToolUse,
} from '@work/application/ports/built-in-tool-uses.port';
import {
  CHANNEL_NOTICES,
  type ChannelNoticesPort,
} from '@work/application/ports/channel-notices.port';
import {
  CHAT_HOLDS,
  type ChatHoldsPort,
} from '@work/application/ports/chat-holds.port';
import {
  CHAT_MARKS,
  type ChatMarksPort,
} from '@work/application/ports/chat-marks.port';
import {
  CHAT_READER,
  type ChatReaderPort,
} from '@work/application/ports/chat-reader.port';
import { CHAT_READINGS } from '@work/application/ports/chat-readings.port';
import {
  CHAT_REPLIES,
  type ChatRepliesPort,
} from '@work/application/ports/chat-replies.port';
import { CHAT_RUNS } from '@work/application/ports/chat-runs.port';
import { CHAT_TOOL_EXTENSIONS } from '@work/application/ports/chat-tool-extensions.port';
import {
  CHATS_WITHOUT_AGENT,
  type ChatsWithoutAgentPort,
} from '@work/application/ports/chats-without-agent.port';
import { CONNECTION_ASKS } from '@work/application/ports/connection-asks.port';
import {
  CONTENT_HASH,
  type ContentHashPort,
} from '@work/application/ports/content-hash.port';
import type { CorrelatedTasksPort } from '@work/application/ports/correlated-tasks.port';
import {
  DISMISSED_PROPOSAL_READER,
  type DismissedProposalReaderPort,
} from '@work/application/ports/dismissed-proposal-reader.port';
import {
  DISPATCHED_RUNS,
  type DispatchedRunsPort,
} from '@work/application/ports/dispatched-runs.port';
import { FILED_TASKS } from '@work/application/ports/filed-tasks.port';
import {
  FOLLOWED_TASKS_READER,
  type FollowedTasksReaderPort,
} from '@work/application/ports/followed-tasks-reader.port';
import {
  GOAL_PROGRESS,
  type GoalProgressPort,
} from '@work/application/ports/goal-progress.port';
import { HAPPENING_ORIGINS } from '@work/application/ports/happening-origins.port';
import { HAPPENING_REACTIONS } from '@work/application/ports/happening-reactions.port';
import {
  INBOX_READER,
  type InboxReaderPort,
} from '@work/application/ports/inbox-reader.port';
import {
  INBOX_REQUESTS,
  type InboxRequestsPort,
} from '@work/application/ports/inbox-requests.port';
import {
  INTEGRATION_TOOL_CALLS,
  type IntegrationToolCallsPort,
} from '@work/application/ports/integration-tool-calls.port';
import {
  LIFECYCLE_HOOKS,
  type LifecycleHooksPort,
} from '@work/application/ports/lifecycle-hooks.port';
import {
  LINE_MAPS,
  type LineMapsPort,
} from '@work/application/ports/line-maps.port';
import {
  LIVE_TASK_DRAFTS,
  type LiveTaskDraftsPort,
} from '@work/application/ports/live-task-drafts.port';
import {
  MAIN_CHATS,
  type MainChatsPort,
} from '@work/application/ports/main-chats.port';
import { MEMBER_INBOXES } from '@work/application/ports/member-inboxes.port';
import {
  MEMORIES_BRIEFED_BEFORE,
  type MemoriesBriefedBeforePort,
} from '@work/application/ports/memories-briefed-before.port';
import { NOTE_FILES } from '@work/application/ports/note-files.port';
import { NOTICES } from '@work/application/ports/notices.port';
import {
  OPEN_TASK_READER,
  type OpenTaskReaderPort,
} from '@work/application/ports/open-task-reader.port';
import {
  PROCESSED_EVENTS,
  type ProcessedEventsPort,
} from '@work/application/ports/processed-events.port';
import {
  PULL_REQUEST_CHECKS,
  type PullRequestChecksPort,
} from '@work/application/ports/pull-request-checks.port';
import {
  PULL_REQUEST_OPENING_HOLDS,
  type PullRequestOpeningHoldsPort,
} from '@work/application/ports/pull-request-opening-holds.port';
import {
  PULL_REQUEST_REVIEW_LOCKS,
  type PullRequestReviewLocksPort,
} from '@work/application/ports/pull-request-review-locks.port';
import {
  PULL_REQUEST_REVIEWING,
  type PullRequestReviewingPort,
} from '@work/application/ports/pull-request-reviewing.port';
import {
  PULL_REQUESTS_BEING_OPENED,
  type PullRequestsBeingOpenedPort,
} from '@work/application/ports/pull-requests-being-opened.port';
import {
  PUSH_ANSWERS,
  type PushAnswersPort,
} from '@work/application/ports/push-answers.port';
import {
  RECEIVE_PACK,
  type ReceivePackPort,
} from '@work/application/ports/receive-pack.port';
import {
  REVIEW_WORK_ACCESS,
  type ReviewWorkAccessPort,
} from '@work/application/ports/review-work-access.port';
import {
  RUN_EVIDENCE,
  type RunEvidencePort,
} from '@work/application/ports/run-evidence.port';
import {
  RUN_JOURNAL_READER,
  type RunJournalReaderPort,
} from '@work/application/ports/run-journal-reader.port';
import {
  RUN_MARKS,
  type RunMarksPort,
} from '@work/application/ports/run-marks.port';
import { RUN_READER } from '@work/application/ports/run-reader.port';
import { RUN_RESULTS } from '@work/application/ports/run-results.port';
import {
  RUN_TOOL_USE_READER,
  type RunToolUseReaderPort,
} from '@work/application/ports/run-tool-use-reader.port';
import { RUN_TOOL_USES } from '@work/application/ports/run-tool-uses.port';
import { RUNNER_TRACE_READER } from '@work/application/ports/runner-trace-reader.port';
import {
  SAVEPOINT,
  type SavepointPort,
} from '@work/application/ports/savepoint.port';
import {
  SENT_BACK_NOTES,
  type SentBackNotesPort,
} from '@work/application/ports/sent-back-notes.port';
import { SENT_BACK_RUNS } from '@work/application/ports/sent-back-runs.port';
import { STATION_ASKS } from '@work/application/ports/station-asks.port';
import { STATION_CONFIG_CANDIDATES } from '@work/application/ports/station-config-candidates.port';
import { STATION_HISTORY } from '@work/application/ports/station-history.port';
import {
  STATION_MEMORIES,
  type StationMemoriesPort,
} from '@work/application/ports/station-memories.port';
import { STATION_PLACEMENTS } from '@work/application/ports/station-placements.port';
import {
  STATION_PROFILES,
  type StationProfilesPort,
} from '@work/application/ports/station-profiles.port';
import {
  STATION_RUN_READER,
  type StationRunReaderPort,
} from '@work/application/ports/station-run-reader.port';
import { STATION_RUNS } from '@work/application/ports/station-runs.port';
import { STATION_TRIALS } from '@work/application/ports/station-trials.port';
import {
  STATION_VARIANTS,
  type StationVariantsPort,
} from '@work/application/ports/station-variants.port';
import {
  STORED_LINES,
  type StoredLinesPort,
} from '@work/application/ports/stored-lines.port';
import { TASK_BLOCKING } from '@work/application/ports/task-blocking.port';
import {
  TASK_DECISIONS,
  type TaskDecisionsPort,
} from '@work/application/ports/task-decisions.port';
import {
  TASK_DRAFT_STATES,
  type TaskDraftStatesPort,
} from '@work/application/ports/task-draft-states.port';
import {
  TASK_HISTORY,
  type TaskHistoryPort,
} from '@work/application/ports/task-history.port';
import {
  TASK_LINE_RUNS,
  type TaskLineRunsPort,
} from '@work/application/ports/task-line-runs.port';
import {
  TASK_LINKS,
  type TaskLinksPort,
} from '@work/application/ports/task-links.port';
import {
  TASK_LOOKUP_READER,
  type TaskLookupReaderPort,
} from '@work/application/ports/task-lookup-reader.port';
import { TASK_MESSAGES } from '@work/application/ports/task-messages.port';
import { TASK_NOTES_FROM_HOOKS } from '@work/application/ports/task-notes-from-hooks.port';
import {
  TASK_NOTICES,
  type TaskNoticesPort,
} from '@work/application/ports/task-notices.port';
import {
  TASK_PLACEMENTS,
  type TaskPlacementsPort,
} from '@work/application/ports/task-placements.port';
import { TASK_PROPOSAL_READER } from '@work/application/ports/task-proposal-reader.port';
import { TASK_PULL_REQUEST_SUMMARIES } from '@work/application/ports/task-pull-request-summaries.port';
import {
  TASK_READER,
  type TaskReaderPort,
} from '@work/application/ports/task-reader.port';
import { TASK_RUN_OUTPUTS } from '@work/application/ports/task-run-outputs.port';
import { TASK_RUN_TRAILS } from '@work/application/ports/task-run-trails.port';
import {
  TASK_VIEWS,
  type TaskViewsPort,
} from '@work/application/ports/task-views.port';
import {
  TASK_WORKSPACES,
  type TaskWorkspacesPort,
} from '@work/application/ports/task-workspaces.port';
import {
  TEAM_INTEGRATIONS,
  type TeamIntegrationsPort,
} from '@work/application/ports/team-integrations.port';
import {
  TEAM_MEMORIES,
  type TeamMemoriesPort,
} from '@work/application/ports/team-memories.port';
import {
  TEAM_NOTICES,
  type TeamNoticesPort,
} from '@work/application/ports/team-notices.port';
import {
  TEAM_SKILLS,
  type TeamSkillsPort,
} from '@work/application/ports/team-skills.port';
import {
  TEAM_WELCOMES,
  type TeamWelcomesPort,
} from '@work/application/ports/team-welcomes.port';
import {
  TOOL_USES,
  type ToolUsesPort,
} from '@work/application/ports/tool-uses.port';
import {
  TRACE_PARENT,
  type TraceParentPort,
} from '@work/application/ports/trace-parent.port';
import { TRACE_SCOPES } from '@work/application/ports/trace-scopes.port';
import {
  TRACED_TASK_READER,
  type TracedTaskReaderPort,
} from '@work/application/ports/traced-task-reader.port';
import {
  TRIAL_FACTS,
  type TrialFactsPort,
} from '@work/application/ports/trial-facts.port';
import {
  TRIAL_PLANNED_MEMORIES,
  type TrialPlannedMemoriesPort,
} from '@work/application/ports/trial-planned-memories.port';
import { TRIAL_START_HOOKS } from '@work/application/ports/trial-start-hooks.port';
import { TRIALABLE_RUNS } from '@work/application/ports/trialable-runs.port';
import {
  TURN_RETAKES,
  type TurnRetakesPort,
} from '@work/application/ports/turn-retakes.port';
import { VARIANT_RUNS } from '@work/application/ports/variant-runs.port';
import { WORK_CHANGES } from '@work/application/ports/work-changes.port';
import { WORK_RUN_LOOKUP } from '@work/application/ports/work-run-lookup.port';
import {
  WORK_STATIONS,
  type WorkStationsPort,
} from '@work/application/ports/work-stations.port';
import { WORK_TASK_LOOKUP } from '@work/application/ports/work-task-lookup.port';
import {
  WORK_TITLES_READER,
  type WorkTitlesReaderPort,
} from '@work/application/ports/work-titles-reader.port';
import {
  LinkArtifactContentQuery,
  ListArtifactsQuery,
  OpenArtifactContentQuery,
  ReadArtifactQuery,
} from '@work/application/queries/artifact.queries';
import {
  ListChatJournalRunsQuery,
  ListChatsQuery,
  ReadChatJournalQuery,
  ReadChatQuery,
  ListThreadsQuery,
  ReadMainChatQuery,
} from '@work/application/queries/chat.queries';
import { ReadEditorConnectionQuery } from '@work/application/queries/editor-connection.query';
import {
  ListGoalsQuery,
  ReadGoalQuery,
} from '@work/application/queries/goal.queries';
import { JoinTaskDraftHandler } from '@work/application/queries/handlers/join-task-draft.handler';
import { LinkArtifactContentHandler } from '@work/application/queries/handlers/link-artifact-content.handler';
import { ListAgentPresenceHandler } from '@work/application/queries/handlers/list-agent-presence.handler';
import { ListArtifactsHandler } from '@work/application/queries/handlers/list-artifacts.handler';
import { ListChatJournalRunsHandler } from '@work/application/queries/handlers/list-chat-journal-runs.handler';
import { ListChatsHandler } from '@work/application/queries/handlers/list-chats.handler';
import { ListGoalsHandler } from '@work/application/queries/handlers/list-goals.handler';
import {
  ListInboxHandler,
  ReadInboxItemHandler,
  ReadInboxNoticeHandler,
} from '@work/application/queries/handlers/list-inbox.handler';
import { ListTaskJournalRunsHandler } from '@work/application/queries/handlers/list-task-journal-runs.handler';
import { ListTaskMovesHandler } from '@work/application/queries/handlers/list-task-moves.handler';
import { ListTaskProposalsHandler } from '@work/application/queries/handlers/list-task-proposals.handler';
import {
  ListBoardPullRequestsHandler,
  ListTaskPullRequestsHandler,
} from '@work/application/queries/handlers/list-task-pull-requests.handler';
import { ListTaskRunsHandler } from '@work/application/queries/handlers/list-task-runs.handler';
import { ListTaskServersHandler } from '@work/application/queries/handlers/list-task-servers.handler';
import {
  ListTasksHandler,
  ReadTaskHandler,
} from '@work/application/queries/handlers/list-tasks.handler';
import {
  ListTeamRunsHandler,
  ReadTeamRunHandler,
} from '@work/application/queries/handlers/list-team-runs.handler';
import { ListThreadsHandler } from '@work/application/queries/handlers/list-threads.handler';
import { OnboardingHandler } from '@work/application/queries/handlers/onboarding.handler';
import { OpenArtifactContentHandler } from '@work/application/queries/handlers/open-artifact-content.handler';
import { PendingMessagesHandler } from '@work/application/queries/handlers/pending-messages.handler';
import { ReadArtifactHandler } from '@work/application/queries/handlers/read-artifact.handler';
import { ReadAttachmentHandler } from '@work/application/queries/handlers/read-attachment.handler';
import { ReadBoardChangesHandler } from '@work/application/queries/handlers/read-board-changes.handler';
import { ReadChatChangesHandler } from '@work/application/queries/handlers/read-chat-changes.handler';
import { ReadChatJournalHandler } from '@work/application/queries/handlers/read-chat-journal.handler';
import { ReadChatHandler } from '@work/application/queries/handlers/read-chat.handler';
import { ReadEditorConnectionHandler } from '@work/application/queries/handlers/read-editor-connection.handler';
import { ReadGoalHandler } from '@work/application/queries/handlers/read-goal.handler';
import { ReadInboxChangesHandler } from '@work/application/queries/handlers/read-inbox-changes.handler';
import { ReadMainChatHandler } from '@work/application/queries/handlers/read-main-chat.handler';
import { ReadRunAttachmentHandler } from '@work/application/queries/handlers/read-run-attachment.handler';
import { ReadRunChangesHandler } from '@work/application/queries/handlers/read-run-changes.handler';
import { ReadRunConfigHandler } from '@work/application/queries/handlers/read-run-config.handler';
import { ReadRunNotesHandler } from '@work/application/queries/handlers/read-run-notes.handler';
import { ReadRunnerHistoryHandler } from '@work/application/queries/handlers/read-runner-history.handler';
import { ReadRunnerTraceHandler } from '@work/application/queries/handlers/read-runner-trace.handler';
import { ReadTaskDraftHandler } from '@work/application/queries/handlers/read-task-draft.handler';
import { ReadTaskJournalHandler } from '@work/application/queries/handlers/read-task-journal.handler';
import { ReadTaskNotesHandler } from '@work/application/queries/handlers/read-task-notes.handler';
import { ReadTaskTraceHandler } from '@work/application/queries/handlers/read-task-trace.handler';
import { WantedPushFilesHandler } from '@work/application/queries/handlers/wanted-push-files.handler';
import { ListAgentPresenceQuery } from '@work/application/queries/list-agent-presence.query';
import {
  ListInboxQuery,
  ReadInboxItemQuery,
  ReadInboxNoticeQuery,
} from '@work/application/queries/list-inbox.query';
import { ListTaskMovesQuery } from '@work/application/queries/list-task-moves.query';
import { ListTaskProposalsQuery } from '@work/application/queries/list-task-proposals.query';
import {
  ListBoardPullRequestsQuery,
  ListTaskPullRequestsQuery,
} from '@work/application/queries/list-task-pull-requests.query';
import { ListTaskRunsQuery } from '@work/application/queries/list-task-runs.query';
import { ListTaskServersQuery } from '@work/application/queries/list-task-servers.query';
import {
  ListTasksQuery,
  ReadTaskQuery,
} from '@work/application/queries/list-tasks.query';
import {
  ListTeamRunsQuery,
  ReadTeamRunQuery,
} from '@work/application/queries/list-team-runs.query';
import { OnboardingQuery } from '@work/application/queries/onboarding.query';
import { PendingMessagesQuery } from '@work/application/queries/pending-messages.query';
import { ReadAttachmentQuery } from '@work/application/queries/read-attachment.query';
import { ReadBoardChangesQuery } from '@work/application/queries/read-board-changes.query';
import { ReadChatChangesQuery } from '@work/application/queries/read-chat-changes.query';
import { ReadInboxChangesQuery } from '@work/application/queries/read-inbox-changes.query';
import { ReadRunAttachmentQuery } from '@work/application/queries/read-run-attachment.query';
import { ReadRunChangesQuery } from '@work/application/queries/read-run-changes.query';
import { ReadRunConfigQuery } from '@work/application/queries/read-run-config.query';
import { ReadRunNotesQuery } from '@work/application/queries/read-run-notes.query';
import { ReadRunnerHistoryQuery } from '@work/application/queries/read-runner-history.query';
import { ReadRunnerTraceQuery } from '@work/application/queries/read-runner-trace.query';
import {
  ListTaskJournalRunsQuery,
  ReadTaskJournalQuery,
} from '@work/application/queries/read-task-journal.query';
import { ReadTaskNotesQuery } from '@work/application/queries/read-task-notes.query';
import { ReadTaskTraceQuery } from '@work/application/queries/read-task-trace.query';
import {
  JoinTaskDraftQuery,
  ReadTaskDraftQuery,
} from '@work/application/queries/task-draft.queries';
import { WantedPushFilesQuery } from '@work/application/queries/wanted-push-files.query';
import { AgentChats } from '@work/application/services/agent-chats.service';
import { AgentGoals } from '@work/application/services/agent-goals.service';
import { AgentInbox } from '@work/application/services/agent-inbox.service';
import { AgentTags } from '@work/application/services/agent-tags.service';
import { AgentThreads } from '@work/application/services/agent-threads.service';
import { AnswerTaskTool } from '@work/application/services/agent-tools/answer-task.tool';
import { ChangeTaskTool } from '@work/application/services/agent-tools/change-task.tool';
import { DismissedProposalsTool } from '@work/application/services/agent-tools/dismissed-proposals.tool';
import {
  ChangeGoalTool,
  FinishGoalTool,
  GoalsTool,
  ProposeGoalTool,
} from '@work/application/services/agent-tools/goal.tools';
import { PlanWakeUpTool } from '@work/application/services/agent-tools/plan-wake-up.tool';
import { ReadArtifactTool } from '@work/application/services/agent-tools/read-artifact.tool';
import { SearchConversationTool } from '@work/application/services/agent-tools/search-conversation.tool';
import { StartTaskTool } from '@work/application/services/agent-tools/start-task.tool';
import { StayQuietTool } from '@work/application/services/agent-tools/stay-quiet.tool';
import { SteerTaskTool } from '@work/application/services/agent-tools/steer-task.tool';
import { UpdateNotebookTool } from '@work/application/services/agent-tools/update-notebook.tool';
import { AgentWakeUps } from '@work/application/services/agent-wake-ups.service';
import { ArtifactLoader } from '@work/application/services/artifact-loader.service';
import { ArtifactViewing } from '@work/application/services/artifact-viewing.service';
import { AttachmentCopies } from '@work/application/services/attachment-copies';
import { BuiltInTools } from '@work/application/services/built-in-tools.service';
import { CandidateLines } from '@work/application/services/candidate-lines.service';
import { CarryBaseGitCall } from '@work/application/services/carry-base-git-call.service';
import { CarryGitCall } from '@work/application/services/carry-git-call.service';
import { ChangeTasksOnRequest } from '@work/application/services/change-tasks-on-request.service';
import { ChannelChats } from '@work/application/services/channel-chats.service';
import { ChatLoader } from '@work/application/services/chat-loader.service';
import { ChatPullRequestToolUse } from '@work/application/services/chat-pull-request.tool-use';
import { ChatRuns } from '@work/application/services/chat-runs.service';
import { ChatTaskProposer } from '@work/application/services/chat-task-proposer';
import { ChatToolExtensions } from '@work/application/services/chat-tool-extensions.service';
import { ChecksToolUse } from '@work/application/services/checks.tool-use';
import { ClaimEvidence } from '@work/application/services/claim-evidence.service';
import { ConnectionsMade } from '@work/application/services/connections-made.service';
import { ContinueChat } from '@work/application/services/continue-chat.service';
import { ConversationLoader } from '@work/application/services/conversation-loader.service';
import { CreateTask } from '@work/application/services/create-task';
import { DeleteChatsWithoutAgent } from '@work/application/services/delete-chats-without-agent.service';
import { DispatchChat } from '@work/application/services/dispatch-chat.service';
import { DispatchTask } from '@work/application/services/dispatch-task.service';
import { DraftSending } from '@work/application/services/draft-sending.service';
import { FiledTasks } from '@work/application/services/filed-tasks.service';
import { FilesLoader } from '@work/application/services/files-loader.service';
import { FollowedTasks } from '@work/application/services/followed-tasks.service';
import { GoalNews } from '@work/application/services/goal-news.service';
import { GoalViews } from '@work/application/services/goal-views.service';
import { HandMoving } from '@work/application/services/hand-moving.service';
import { HappeningOrigins } from '@work/application/services/happening-origins.service';
import { HistoryAccesses } from '@work/application/services/history-accesses.service';
import { InboxRequestLoader } from '@work/application/services/inbox-request-loader.service';
import { InboxRequests } from '@work/application/services/inbox-requests.service';
import { IntegrationTaskViews } from '@work/application/services/integration-task-views.service';
import { IntegrationTools } from '@work/application/services/integration-tools.service';
import { LaterPushHook } from '@work/application/services/later-push-hook';
import { LineAgents } from '@work/application/services/line-agents.service';
import { LineLoader } from '@work/application/services/line-loader.service';
import { LineResuming } from '@work/application/services/line-resuming.service';
import { LookBackAtTasks } from '@work/application/services/look-back-at-tasks.service';
import { MainChatStandIns } from '@work/application/services/main-chat-stand-ins.service';
import { MemberInboxes } from '@work/application/services/member-inboxes.service';
import { MessageSending } from '@work/application/services/message-sending.service';
import { NamedAgents } from '@work/application/services/named-agents.service';
import { NoteFiles } from '@work/application/services/note-files.service';
import { NoticeLoader } from '@work/application/services/notice-loader.service';
import { Notices } from '@work/application/services/notices.service';
import { OfferNamingAgents } from '@work/application/services/offer-naming-agents.service';
import { OpenHeldPullRequests } from '@work/application/services/open-held-pull-requests.service';
import { OpenPullRequest } from '@work/application/services/open-pull-request.service';
import { OpenTasksToolUse } from '@work/application/services/open-tasks.tool-use';
import { OutsideTaskNotices } from '@work/application/services/outside-task-notices.service';
import { ProposeTaskToolUse } from '@work/application/services/propose-task.tool-use';
import { PullRequestOpeningHook } from '@work/application/services/pull-request-opening-hook';
import { PullRequestToolUse } from '@work/application/services/pull-request.tool-use';
import { PurgeProcessedEvents } from '@work/application/services/purge-processed-events.service';
import { PurgeToolUses } from '@work/application/services/purge-tool-uses.service';
import { PushFiles } from '@work/application/services/push-files.service';
import { ReactToHappenings } from '@work/application/services/react-to-happenings.service';
import { ReconcileSetup } from '@work/application/services/reconcile-setup.service';
import { ReconcileTaskPullRequests } from '@work/application/services/reconcile-task-pull-requests.service';
import { ReleaseSuspendedHolds } from '@work/application/services/release-suspended-holds.service';
import { ResumeTaskRun } from '@work/application/services/resume-task-run.service';
import { ReviewCommentToolUse } from '@work/application/services/review-comment.tool-use';
import { ReviewToolUse } from '@work/application/services/review.tool-use';
import { RunAccess } from '@work/application/services/run-access.service';
import { RunCatalog } from '@work/application/services/run-catalog.service';
import { RunEvidences } from '@work/application/services/run-evidences.service';
import { RunFiles } from '@work/application/services/run-files.service';
import { RunLoader } from '@work/application/services/run-loader.service';
import { RunRouting } from '@work/application/services/run-routing.service';
import { RunToolUses } from '@work/application/services/run-tool-uses.service';
import { RunTraces } from '@work/application/services/run-traces.service';
import { RunWorks } from '@work/application/services/run-works.service';
import { SecondTries } from '@work/application/services/second-tries.service';
import { SeenBlockers } from '@work/application/services/seen-blockers';
import { SentBackRuns } from '@work/application/services/sent-back-runs.service';
import { SessionRenewals } from '@work/application/services/session-renewals.service';
import { SetupStatus } from '@work/application/services/setup-status.service';
import { StartAgentTasks } from '@work/application/services/start-agent-tasks.service';
import { StationConfigCandidates } from '@work/application/services/station-config-candidates.service';
import { StationOrdering } from '@work/application/services/station-ordering';
import { StationPlacements } from '@work/application/services/station-placements.service';
import { StationRunHistories } from '@work/application/services/station-run-histories.service';
import { StationRuns } from '@work/application/services/station-runs.service';
import { StationSkills } from '@work/application/services/station-skills.service';
import { StationTrials } from '@work/application/services/station-trials.service';
import { SteerGoalTasks } from '@work/application/services/steer-goal-tasks.service';
import { TakeTurn } from '@work/application/services/take-turn.service';
import { TaskNotesFromHooks } from '@work/application/services/task-notes-from-hooks.service';
import { TaskProposalDecisions } from '@work/application/services/task-proposal-decisions';
import { TaskQuestions } from '@work/application/services/task-questions.service';
import { TaskRunOutputs } from '@work/application/services/task-run-outputs.service';
import { TaskRunProposer } from '@work/application/services/task-run-proposer';
import { TaskRunStartGate } from '@work/application/services/task-run-start-gate.service';
import { TaskViews } from '@work/application/services/task-views.service';
import { TeamIntegrations } from '@work/application/services/team-integrations.service';
import { ThreadWords } from '@work/application/services/thread-words.service';
import { ToolSources } from '@work/application/services/tool-sources.service';
import { ToolUsedHooks } from '@work/application/services/tool-used-hooks.service';
import { TouchedFiles } from '@work/application/services/touched-files';
import { TraceScopes } from '@work/application/services/trace-scopes.service';
import { TracesLoader } from '@work/application/services/traces-loader.service';
import { TrialStartHooks } from '@work/application/services/trial-start-hooks.service';
import { TrialableRuns } from '@work/application/services/trialable-runs.service';
import { Turns } from '@work/application/services/turns.service';
import { VariantLines } from '@work/application/services/variant-lines.service';
import { WorkAccess } from '@work/application/services/work-access.service';
import { WorkRunLabels } from '@work/application/services/work-run-labels';
import { WorkRunLookup } from '@work/application/services/work-run-lookup.service';
import { WorkTaskLookup } from '@work/application/services/work-task-lookup.service';
import { WorkingCopyTargets } from '@work/application/services/working-copy-targets.service';
import {
  ARTIFACT_REPOSITORY,
  type ArtifactRepository,
} from '@work/domain/repositories/artifact.repository';
import {
  CHAT_REPOSITORY,
  type ChatRepository,
} from '@work/domain/repositories/chat.repository';
import {
  DISPATCH_REPOSITORY,
  type DispatchRepository,
} from '@work/domain/repositories/dispatch.repository';
import {
  GOAL_REPOSITORY,
  type GoalRepository,
} from '@work/domain/repositories/goal.repository';
import {
  INBOX_REQUEST_REPOSITORY,
  type InboxRequestRepository,
} from '@work/domain/repositories/inbox-request.repository';
import {
  NOTICE_REPOSITORY,
  type NoticeRepository,
} from '@work/domain/repositories/notice.repository';
import {
  TASK_PROPOSAL_SETS,
  type TaskProposalSetRepository,
} from '@work/domain/repositories/task-proposal-set.repository';
import {
  TASK_REPOSITORY,
  type TaskRepository,
} from '@work/domain/repositories/task.repository';
import { LinesLineMaps } from '@work/infrastructure/acl/lines.adapter';
import { QuestionRuns } from '@work/infrastructure/acl/question-runs.adapter';
import { RunnersBaseBuildFetches } from '@work/infrastructure/acl/runners-base-build-fetches.adapter';
import { RunnersKeptWorkingCopyStores } from '@work/infrastructure/acl/runners-kept-working-copy-stores.adapter';
import { RunsHarnessCatalogue } from '@work/infrastructure/acl/runs-harness-catalogue';
import { LinesStationVariants } from '@work/infrastructure/acl/station-variants.adapter';
import { StoredLines } from '@work/infrastructure/acl/stored-lines.adapter';
import { DrizzleTaskDraftStates } from '@work/infrastructure/collab/drizzle-task-draft-states';
import { HocuspocusLiveTaskDrafts } from '@work/infrastructure/collab/hocuspocus-live-task-drafts';
import { WORK_PAYLOAD_TYPES } from '@work/infrastructure/events/work-payload-types';
import { GitReceivePack } from '@work/infrastructure/git/receive-pack';
import { GitHubPullRequestChecks } from '@work/infrastructure/github/github-pull-request-checks';
import { GitHubTaskPullRequestSummaries } from '@work/infrastructure/github/github-task-pull-request-summaries';
import { SignedArtifactLinks } from '@work/infrastructure/links/signed-artifact-links';
import { WebTaskLinks } from '@work/infrastructure/links/web-task-links';
import { DrizzleChatReadings } from '@work/infrastructure/persistence/drizzle/ledgers/chat-readings.ledger';
import { DrizzleChatReplies } from '@work/infrastructure/persistence/drizzle/ledgers/chat-replies.ledger';
import { DrizzleMainChats } from '@work/infrastructure/persistence/drizzle/ledgers/main-chats.ledger';
import { DrizzleProcessedEvents } from '@work/infrastructure/persistence/drizzle/ledgers/processed-events.ledger';
import { DrizzlePullRequestOpeningHolds } from '@work/infrastructure/persistence/drizzle/ledgers/pull-request-opening-holds.ledger';
import { DrizzlePullRequestsBeingOpened } from '@work/infrastructure/persistence/drizzle/ledgers/pull-requests-being-opened.ledger';
import { DrizzlePushAnswers } from '@work/infrastructure/persistence/drizzle/ledgers/push-answers.ledger';
import { DrizzleRunMarks } from '@work/infrastructure/persistence/drizzle/ledgers/run-marks.ledger';
import { DrizzleTeamWelcomes } from '@work/infrastructure/persistence/drizzle/ledgers/team-welcomes.ledger';
import { DrizzleToolUses } from '@work/infrastructure/persistence/drizzle/ledgers/tool-uses.ledger';
import { DrizzleTurnRetakes } from '@work/infrastructure/persistence/drizzle/ledgers/turn-retakes.ledger';
import { DrizzleWorkStations } from '@work/infrastructure/persistence/drizzle/projections/work-stations.projection';
import { DrizzlePullRequestReviewLocks } from '@work/infrastructure/persistence/drizzle/pull-request-review-locks';
import { DrizzleAgentCausedTasks } from '@work/infrastructure/persistence/drizzle/readers/agent-caused-tasks.reader';
import { DrizzleAgentPresenceReader } from '@work/infrastructure/persistence/drizzle/readers/agent-presence.reader';
import { DrizzleAgentTasksReader } from '@work/infrastructure/persistence/drizzle/readers/agent-tasks.reader';
import { DrizzleArtifactReader } from '@work/infrastructure/persistence/drizzle/readers/artifact.reader';
import { DrizzleAttachmentReader } from '@work/infrastructure/persistence/drizzle/readers/attachment.reader';
import { DrizzleBoardChanges } from '@work/infrastructure/persistence/drizzle/readers/board-changes.reader';
import { DrizzleChatHolds } from '@work/infrastructure/persistence/drizzle/readers/chat-holds.reader';
import { DrizzleChatMarks } from '@work/infrastructure/persistence/drizzle/readers/chat-marks.reader';
import { DrizzleChatReader } from '@work/infrastructure/persistence/drizzle/readers/chat.reader';
import { DrizzleChatsWithoutAgent } from '@work/infrastructure/persistence/drizzle/readers/chats-without-agent.reader';
import { DrizzleCorrelatedTasks } from '@work/infrastructure/persistence/drizzle/readers/correlated-tasks.reader';
import { DrizzleDismissedProposalReader } from '@work/infrastructure/persistence/drizzle/readers/dismissed-proposal.reader';
import { DrizzleDispatchedRuns } from '@work/infrastructure/persistence/drizzle/readers/dispatched-runs.reader';
import { DrizzleFollowedTasksReader } from '@work/infrastructure/persistence/drizzle/readers/followed-tasks.reader';
import { DrizzleGoalProgress } from '@work/infrastructure/persistence/drizzle/readers/goal-progress.reader';
import { DrizzleInboxReader } from '@work/infrastructure/persistence/drizzle/readers/inbox.reader';
import { DrizzleOpenTaskReader } from '@work/infrastructure/persistence/drizzle/readers/open-task.reader';
import { DrizzleRunJournalReader } from '@work/infrastructure/persistence/drizzle/readers/run-journal.reader';
import { DrizzleRunToolUseReader } from '@work/infrastructure/persistence/drizzle/readers/run-tool-use.reader';
import { DrizzleRunReader } from '@work/infrastructure/persistence/drizzle/readers/run.reader';
import { DrizzleRunnerTraceReader } from '@work/infrastructure/persistence/drizzle/readers/runner-trace.reader';
import { DrizzleSentBackNotes } from '@work/infrastructure/persistence/drizzle/readers/sent-back-notes.reader';
import { DrizzleStationAsks } from '@work/infrastructure/persistence/drizzle/readers/station-asks.reader';
import { DrizzleStationRunReader } from '@work/infrastructure/persistence/drizzle/readers/station-run.reader';
import { DrizzleTaskBlocking } from '@work/infrastructure/persistence/drizzle/readers/task-blocking.reader';
import { DrizzleTaskHistory } from '@work/infrastructure/persistence/drizzle/readers/task-history.reader';
import { DrizzleTaskLineRuns } from '@work/infrastructure/persistence/drizzle/readers/task-line-runs.reader';
import { DrizzleTaskLookupReader } from '@work/infrastructure/persistence/drizzle/readers/task-lookup.reader';
import { DrizzleTaskMessages } from '@work/infrastructure/persistence/drizzle/readers/task-messages.reader';
import { DrizzleTaskPlacements } from '@work/infrastructure/persistence/drizzle/readers/task-placements.reader';
import { DrizzleTaskProposalReader } from '@work/infrastructure/persistence/drizzle/readers/task-proposal.reader';
import { DrizzleTaskRunTrails } from '@work/infrastructure/persistence/drizzle/readers/task-run-trails.reader';
import { DrizzleTaskWorkspaces } from '@work/infrastructure/persistence/drizzle/readers/task-workspaces.reader';
import { DrizzleTaskReader } from '@work/infrastructure/persistence/drizzle/readers/task.reader';
import { DrizzleTracedTaskReader } from '@work/infrastructure/persistence/drizzle/readers/traced-task.reader';
import { DrizzleTrialFacts } from '@work/infrastructure/persistence/drizzle/readers/trial-facts.reader';
import { DrizzleVariantRuns } from '@work/infrastructure/persistence/drizzle/readers/variant-runs.reader';
import { DrizzleWorkArchiveHolders } from '@work/infrastructure/persistence/drizzle/readers/work-archive-holders.reader';
import { DrizzleWorkChanges } from '@work/infrastructure/persistence/drizzle/readers/work-changes.reader';
import { DrizzleWorkTitlesReader } from '@work/infrastructure/persistence/drizzle/readers/work-titles.reader';
import { DrizzleArtifactRepository } from '@work/infrastructure/persistence/drizzle/repositories/artifact.repository';
import { DrizzleChatRepository } from '@work/infrastructure/persistence/drizzle/repositories/chat.repository';
import { DrizzleDispatchRepository } from '@work/infrastructure/persistence/drizzle/repositories/dispatch.repository';
import { DrizzleGoalRepository } from '@work/infrastructure/persistence/drizzle/repositories/goal.repository';
import { DrizzleInboxRequestRepository } from '@work/infrastructure/persistence/drizzle/repositories/inbox-request.repository';
import { DrizzleNoticeRepository } from '@work/infrastructure/persistence/drizzle/repositories/notice.repository';
import { DrizzleTaskProposalSetRepository } from '@work/infrastructure/persistence/drizzle/repositories/task-proposal-set.repository';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { DrizzleStationDeletionGuard } from '@work/infrastructure/persistence/drizzle/station-deletion.guard';
import { S3AttachmentStore } from '@work/infrastructure/storage/s3-attachment.store';
import { S3Readiness } from '@work/infrastructure/storage/s3-readiness';
import { HashedTraceParent } from '@work/infrastructure/tracing/hashed-trace-parent';
import { TaskDraftCollab } from '@work/presentation/collab/task-draft.collab';
import { workStationSubscribers } from '@work/presentation/events/work-stations.subscribers';
import { workProjections } from '@work/presentation/events/work.projections';
import { workSubscribers } from '@work/presentation/events/work.subscribers';
import { AdminChatsWithoutAgentController } from '@work/presentation/http/controllers/admin-chats-without-agent.controller';
import { AgentPresenceController } from '@work/presentation/http/controllers/agent-presence.controller';
import {
  ARTIFACT_CONTENT_PATH,
  ArtifactContentController,
} from '@work/presentation/http/controllers/artifact-content.controller';
import { ArtifactController } from '@work/presentation/http/controllers/artifact.controller';
import { AttachmentController } from '@work/presentation/http/controllers/attachment.controller';
import { BaseGitController } from '@work/presentation/http/controllers/base-git.controller';
import { ChatController } from '@work/presentation/http/controllers/chat.controller';
import { EditorConnectionController } from '@work/presentation/http/controllers/editor-connection.controller';
import { GitController } from '@work/presentation/http/controllers/git.controller';
import { GoalController } from '@work/presentation/http/controllers/goal.controller';
import { InboxController } from '@work/presentation/http/controllers/inbox.controller';
import { OnboardingController } from '@work/presentation/http/controllers/onboarding.controller';
import { RunWorkController } from '@work/presentation/http/controllers/run-work.controller';
import { ServerForwardController } from '@work/presentation/http/controllers/server-forward.controller';
import { ServerStartController } from '@work/presentation/http/controllers/server-start.controller';
import { TaskController } from '@work/presentation/http/controllers/task.controller';
import { WORK_CHANGE_NOTICES } from '@work/presentation/live/work.change-notices';
import { LeaveQuestionsWorker } from '@work/presentation/workers/leave-questions.worker';
import { OfferNamingAgentsWorker } from '@work/presentation/workers/offer-naming-agents.worker';
import { OpenHeldPullRequestsWorker } from '@work/presentation/workers/open-held-pull-requests.worker';
import { ProcessedEventsWorker } from '@work/presentation/workers/processed-events.worker';
import { ReconcileTaskPullRequestsWorker } from '@work/presentation/workers/reconcile-task-pull-requests.worker';
import { ReleaseSuspendedHoldsWorker } from '@work/presentation/workers/release-suspended-holds.worker';
import { RenewQuietSessionsWorker } from '@work/presentation/workers/renew-quiet-sessions.worker';
import { ToolUsesWorker } from '@work/presentation/workers/tool-uses.worker';
import { TurnsWorker } from '@work/presentation/workers/turns.worker';

const WORK_EVENTS = Symbol('WORK_EVENTS');

const WORK_STATION_EVENTS = Symbol('WORK_STATION_EVENTS');

export const WORK_CONTROLLERS: readonly Type[] = [
  RunWorkController,
  InboxController,
  AttachmentController,
  ArtifactController,
  ArtifactContentController,
  GoalController,
  GitController,
  BaseGitController,
  TaskController,
  ChatController,
  EditorConnectionController,
  ServerForwardController,
  ServerStartController,
  OnboardingController,
  AgentPresenceController,
  AdminChatsWithoutAgentController,
];

export const WORK_PROVIDERS: readonly Provider[] = [
  { provide: TASK_HISTORY, useClass: DrizzleTaskHistory },
  { provide: STATION_ASKS, useClass: DrizzleStationAsks },
  {
    provide: FILED_TASKS,
    inject: [
      LINE_MAPS,
      TASK_PLACEMENTS,
      TASK_REPOSITORY,
      CreateTask,
      ID_GENERATOR,
      CLOCK,
      TRANSACTION,
    ],
    useFactory: (
      lines: LineMapsPort,
      placements: TaskPlacementsPort,
      tasks: TaskRepository,
      creating: CreateTask,
      ids: IdGeneratorPort,
      clock: ClockPort,
      transaction: TransactionPort,
    ) =>
      new FiledTasks(
        lines,
        placements,
        tasks,
        creating,
        ids,
        clock,
        transaction,
      ),
  },
  { provide: DISPATCHED_RUNS, useClass: DrizzleDispatchedRuns },
  { provide: VARIANT_RUNS, useClass: DrizzleVariantRuns },

  {
    provide: WORK_RUN_LOOKUP,
    inject: [
      RUN_FACTS,
      RUN_LEASES,
      DISPATCHED_RUNS,
      TASK_REPOSITORY,
      CHAT_REPOSITORY,
      LINE_MAPS,
      RUN_JOURNAL_READER,
      RUN_JOURNAL_READINGS,
      TRIAL_PLANNED_MEMORIES,
    ],
    useFactory: (
      facts: RunFactsPort,
      leases: RunLeasesPort,
      dispatches: DispatchedRunsPort,
      tasks: TaskRepository,
      chats: ChatRepository,
      lines: LineMapsPort,
      journals: RunJournalReaderPort,
      readings: RunJournalReadingsPort,
      plannedMemories: TrialPlannedMemoriesPort,
    ) =>
      new WorkRunLookup(
        facts,
        leases,
        dispatches,
        tasks,
        chats,
        lines,
        journals,
        readings,
        plannedMemories,
      ),
  },

  {
    provide: WORK_TASK_LOOKUP,
    inject: [TASK_LOOKUP_READER, TASK_REPOSITORY, LINE_MAPS],
    useFactory: (
      readings: TaskLookupReaderPort,
      tasks: TaskRepository,
      lines: LineMapsPort,
    ) => new WorkTaskLookup(readings, tasks, lines),
  },

  {
    provide: CONNECTION_ASKS,
    inject: [TASK_REPOSITORY, LINE_MAPS, CLOCK, TRANSACTION],
    useFactory: (
      tasks: TaskRepository,
      lines: LineMapsPort,
      clock: ClockPort,
      transaction: TransactionPort,
    ) => new ConnectionsMade(tasks, lines, clock, transaction),
  },

  {
    provide: RUN_EVIDENCE,
    inject: [
      RUN_FACTS,
      TASK_REPOSITORY,
      RUN_JOURNAL_READER,
      DISPATCH_REPOSITORY,
      RUN_JOURNAL_READINGS,
      LINE_MAPS,
      WORKING_COPY_HANDOFFS,
    ],
    useFactory: (
      runs: RunFactsPort,
      tasks: TaskRepository,
      journals: RunJournalReaderPort,
      dispatches: DispatchRepository,
      readings: RunJournalReadingsPort,
      lines: LineMapsPort,
      handoffs: WorkingCopyHandoffsPort,
    ) =>
      new RunEvidences(
        runs,
        tasks,
        journals,
        dispatches,
        readings,
        lines,
        handoffs,
      ),
  },

  {
    provide: LineResuming,
    inject: [TASK_PLACEMENTS, RUN_FACTS, DispatchTask, CLOCK],
    useFactory: (
      placements: TaskPlacementsPort,
      facts: RunFactsPort,
      dispatch: DispatchTask,
      clock: ClockPort,
    ) => new LineResuming(placements, facts, dispatch, clock),
  },

  {
    provide: HandMoving,
    inject: [TASK_PLACEMENTS, DispatchTask, LineResuming, CLOCK],
    useFactory: (
      placements: TaskPlacementsPort,
      dispatch: DispatchTask,
      resuming: LineResuming,
      clock: ClockPort,
    ) => new HandMoving(placements, dispatch, resuming, clock),
  },

  {
    provide: RunRouting,
    inject: [TASK_PLACEMENTS, DispatchTask, CLOCK, PULL_REQUEST_CHECKS],
    useFactory: (
      placements: TaskPlacementsPort,
      dispatch: DispatchTask,
      clock: ClockPort,
      checks: PullRequestChecksPort,
    ) => new RunRouting(placements, dispatch, clock, checks),
  },

  {
    provide: ClaimEvidence,
    inject: [RUN_JOURNAL_READER, RUN_JOURNAL_READINGS],
    useFactory: (
      journals: RunJournalReaderPort,
      readings: RunJournalReadingsPort,
    ) => new ClaimEvidence(journals, readings),
  },

  {
    provide: TakeTurn,
    inject: [
      RUN_TURNS,
      RUNS,
      DISPATCH_REPOSITORY,
      TASK_REPOSITORY,
      LINE_MAPS,
      RUN_JOURNAL_READER,
      TASK_VIEWS,
      LIFECYCLE_HOOKS,
      FilesLoader,
      RunRouting,
      RUN_JOURNAL_READINGS,
      ResumeTaskRun,
      LineResuming,
      ClaimEvidence,
    ],
    useFactory: (
      turns: RunTurnsPort,
      runs: RunsPort,
      dispatches: DispatchRepository,
      tasks: TaskRepository,
      lines: LineMapsPort,
      journals: RunJournalReaderPort,
      taskViews: TaskViewsPort,
      hooks: LifecycleHooksPort,
      files: FilesLoader,
      routing: RunRouting,
      readings: RunJournalReadingsPort,
      resuming: ResumeTaskRun,
      lineResuming: LineResuming,
      claims: ClaimEvidence,
    ) =>
      new TakeTurn(
        turns,
        runs,
        dispatches,
        tasks,
        lines,
        journals,
        taskViews,
        hooks,
        files,
        routing,
        readings,
        resuming,
        lineResuming,
        claims,
      ),
  },

  {
    provide: ResumeTaskRun,
    inject: [RUNS, DISPATCH_REPOSITORY, TeamIntegrations, TRANSACTION, LOGGER],
    useFactory: (
      runs: RunsPort,
      dispatches: DispatchRepository,
      integrations: TeamIntegrations,
      transaction: TransactionPort,
      logger: LoggerPort,
    ) => new ResumeTaskRun(runs, dispatches, integrations, transaction, logger),
  },

  { provide: PROCESSED_EVENTS, useClass: DrizzleProcessedEvents },
  {
    provide: PULL_REQUEST_REVIEW_LOCKS,
    useClass: DrizzlePullRequestReviewLocks,
  },

  DrizzleDispatchRepository,

  { provide: DISPATCH_REPOSITORY, useExisting: DrizzleDispatchRepository },

  DrizzleTaskRepository,

  { provide: TASK_REPOSITORY, useExisting: DrizzleTaskRepository },

  { provide: TASK_DRAFT_STATES, useClass: DrizzleTaskDraftStates },

  { provide: TASK_WORKSPACES, useClass: DrizzleTaskWorkspaces },

  { provide: LIVE_TASK_DRAFTS, useClass: HocuspocusLiveTaskDrafts },

  {
    provide: DraftSending,
    inject: [WorkAccess, LIVE_TASK_DRAFTS, LOGGER],
    useFactory: (
      access: WorkAccess,
      live: LiveTaskDraftsPort,
      logger: LoggerPort,
    ) => new DraftSending(access, live, logger),
  },

  TaskDraftCollab,

  DrizzleChatRepository,

  { provide: CHAT_REPOSITORY, useExisting: DrizzleChatRepository },

  DrizzleTaskProposalSetRepository,

  {
    provide: TASK_PROPOSAL_SETS,
    useExisting: DrizzleTaskProposalSetRepository,
  },

  { provide: TASK_PROPOSAL_READER, useClass: DrizzleTaskProposalReader },

  {
    provide: TaskProposalDecisions,
    inject: [
      TASK_PROPOSAL_SETS,
      TASK_LOOKUP_READER,
      LINE_MAPS,
      WorkAccess,
      TRANSACTION,
      CLOCK,
    ],
    useFactory: (
      proposalSets: TaskProposalSetRepository,
      tasks: TaskLookupReaderPort,
      lines: LineMapsPort,
      access: WorkAccess,
      transaction: TransactionPort,
      clock: ClockPort,
    ) =>
      new TaskProposalDecisions(
        proposalSets,
        tasks,
        lines,
        access,
        transaction,
        clock,
      ),
  },

  DrizzleInboxRequestRepository,

  {
    provide: INBOX_REQUEST_REPOSITORY,
    useExisting: DrizzleInboxRequestRepository,
  },

  {
    provide: InboxRequests,
    inject: [
      INBOX_REQUEST_REPOSITORY,
      TASK_REPOSITORY,
      TRANSACTION,
      ID_GENERATOR,
      CLOCK,
    ],
    useFactory: (
      inboxRequests: InboxRequestRepository,
      tasks: TaskRepository,
      transaction: TransactionPort,
      ids: IdGeneratorPort,
      clock: ClockPort,
    ) => new InboxRequests(inboxRequests, tasks, transaction, ids, clock),
  },
  { provide: INBOX_REQUESTS, useExisting: InboxRequests },

  DrizzleNoticeRepository,

  { provide: NOTICE_REPOSITORY, useExisting: DrizzleNoticeRepository },

  {
    provide: MemberInboxes,
    inject: [INBOX_READER, WorkAccess],
    useFactory: (inbox: InboxReaderPort, access: WorkAccess) =>
      new MemberInboxes(inbox, access),
  },
  { provide: MEMBER_INBOXES, useExisting: MemberInboxes },

  {
    provide: Notices,
    inject: [NOTICE_REPOSITORY, WorkAccess, TRANSACTION, ID_GENERATOR, CLOCK],
    useFactory: (
      notices: NoticeRepository,
      access: WorkAccess,
      transaction: TransactionPort,
      ids: IdGeneratorPort,
      clock: ClockPort,
    ) => new Notices(notices, access, transaction, ids, clock),
  },
  {
    provide: NoticeLoader,
    inject: [NOTICE_REPOSITORY, WorkAccess],
    useFactory: (notices: NoticeRepository, access: WorkAccess) =>
      new NoticeLoader(notices, access),
  },
  { provide: NOTICES, useExisting: Notices },

  {
    provide: InboxRequestLoader,
    inject: [INBOX_REQUEST_REPOSITORY, TASK_REPOSITORY, LINE_MAPS, WorkAccess],
    useFactory: (
      inboxRequests: InboxRequestRepository,
      tasks: TaskRepository,
      lines: LineMapsPort,
      access: WorkAccess,
    ) => new InboxRequestLoader(inboxRequests, tasks, lines, access),
  },

  {
    provide: TASK_LINKS,
    inject: [ENV],
    useFactory: (env: Env) => new WebTaskLinks(publicUrlOf(env)),
  },

  {
    provide: TASK_VIEWS,
    inject: [
      TASK_REPOSITORY,
      LINE_MAPS,
      WORKSPACE_READER,
      TASK_LINKS,
      DISPATCH_REPOSITORY,
      IntegrationTaskViews,
    ],
    useFactory: (
      tasks: TaskRepository,
      lines: LineMapsPort,
      workspaces: WorkspaceReaderPort,
      links: TaskLinksPort,
      dispatches: DispatchRepository,
      views: IntegrationTaskViews,
    ) => new TaskViews(tasks, lines, workspaces, links, dispatches, views),
  },

  {
    provide: TASK_NOTES_FROM_HOOKS,
    inject: [
      TASK_REPOSITORY,
      LINE_MAPS,
      PROCESSED_EVENTS,
      TASK_PLACEMENTS,
      DispatchTask,
      TRANSACTION,
      CLOCK,
    ],
    useFactory: (
      tasks: TaskRepository,
      lines: LineMapsPort,
      processedEvents: ProcessedEventsPort,
      placements: TaskPlacementsPort,
      dispatch: DispatchTask,
      transaction: TransactionPort,
      clock: ClockPort,
    ) =>
      new TaskNotesFromHooks(
        tasks,
        lines,
        processedEvents,
        placements,
        dispatch,
        transaction,
        clock,
      ),
  },

  {
    provide: PurgeProcessedEvents,
    inject: [PROCESSED_EVENTS, CLOCK],
    useFactory: (processedEvents: ProcessedEventsPort, clock: ClockPort) =>
      new PurgeProcessedEvents(processedEvents, clock),
  },

  {
    provide: ProcessedEventsWorker,
    inject: [PurgeProcessedEvents, LOGGER],
    useFactory: (purging: PurgeProcessedEvents, logger: LoggerPort) =>
      new ProcessedEventsWorker(purging, logger),
  },

  {
    provide: TaskRunStartGate,
    inject: [RUN_START_GATES, TASK_VIEWS, LIFECYCLE_HOOKS],
    useFactory: (
      gates: RunStartGatesPort,
      taskViews: TaskViewsPort,
      hooks: LifecycleHooksPort,
    ) => {
      const gate = new TaskRunStartGate(taskViews, hooks);

      gates.register(gate);

      return gate;
    },
  },
  {
    provide: TRIAL_START_HOOKS,
    inject: [DISPATCH_REPOSITORY, TASK_VIEWS, LIFECYCLE_HOOKS],
    useFactory: (
      dispatches: DispatchRepository,
      taskViews: TaskViewsPort,
      hooks: LifecycleHooksPort,
    ) => new TrialStartHooks(dispatches, taskViews, hooks),
  },
  {
    provide: DrizzleWorkArchiveHolders,
    inject: [ARCHIVE_HOLDERS, DrizzleContext],
    useFactory: (holders: ArchiveHoldersPort, context: DrizzleContext) => {
      const work = new DrizzleWorkArchiveHolders(context);

      holders.register(work);

      return work;
    },
  },
  { provide: CHAT_READINGS, useClass: DrizzleChatReadings },
  { provide: TEAM_WELCOMES, useClass: DrizzleTeamWelcomes },
  { provide: RUN_MARKS, useClass: DrizzleRunMarks },
  { provide: TURN_RETAKES, useClass: DrizzleTurnRetakes },
  {
    provide: PULL_REQUEST_OPENING_HOLDS,
    useClass: DrizzlePullRequestOpeningHolds,
  },
  { provide: CHAT_READER, useClass: DrizzleChatReader },
  { provide: GOAL_REPOSITORY, useClass: DrizzleGoalRepository },
  { provide: GOAL_PROGRESS, useClass: DrizzleGoalProgress },
  {
    provide: GoalViews,
    inject: [GOAL_REPOSITORY, GOAL_PROGRESS, WorkAccess],
    useFactory: (
      goals: GoalRepository,
      progress: GoalProgressPort,
      access: WorkAccess,
    ) => new GoalViews(goals, progress, access),
  },
  {
    provide: AgentGoals,
    inject: [
      GOAL_REPOSITORY,
      GOAL_PROGRESS,
      CHAT_REPOSITORY,
      LINE_MAPS,
      TRANSACTION,
      ID_GENERATOR,
      CLOCK,
    ],
    useFactory: (
      goals: GoalRepository,
      progress: GoalProgressPort,
      chats: ChatRepository,
      lines: LineMapsPort,
      transaction: TransactionPort,
      ids: IdGeneratorPort,
      clock: ClockPort,
    ) => new AgentGoals(goals, progress, chats, lines, transaction, ids, clock),
  },
  {
    provide: SteerGoalTasks,
    inject: [
      GOAL_REPOSITORY,
      GOAL_PROGRESS,
      TASK_REPOSITORY,
      LINE_MAPS,
      AGENTS,
      DispatchTask,
      TRANSACTION,
      CLOCK,
    ],
    useFactory: (
      goals: GoalRepository,
      progress: GoalProgressPort,
      tasks: TaskRepository,
      lines: LineMapsPort,
      agents: AgentsPort,
      dispatch: DispatchTask,
      transaction: TransactionPort,
      clock: ClockPort,
    ) =>
      new SteerGoalTasks(
        goals,
        progress,
        tasks,
        lines,
        agents,
        dispatch,
        transaction,
        clock,
      ),
  },
  {
    provide: FollowGoals,
    inject: [GOAL_REPOSITORY, GoalNews],
    useFactory: (goals: GoalRepository, news: GoalNews) =>
      new FollowGoals(goals, news),
  },
  {
    provide: GoalNews,
    inject: [CHAT_REPOSITORY, WAKE_UPS, TRANSACTION, CLOCK],
    useFactory: (
      chats: ChatRepository,
      wakeUps: WakeUpsPort,
      transaction: TransactionPort,
      clock: ClockPort,
    ) => new GoalNews(chats, wakeUps, transaction, clock),
  },
  DrizzleArtifactRepository,
  { provide: ARTIFACT_REPOSITORY, useExisting: DrizzleArtifactRepository },
  { provide: ARTIFACT_READER, useClass: DrizzleArtifactReader },
  {
    provide: ARTIFACT_LINKS,
    inject: [ENV],
    useFactory: (env: Env) =>
      new SignedArtifactLinks(
        env.BETTER_AUTH_SECRET,
        `/${API_PREFIX}/${ARTIFACT_CONTENT_PATH}`,
      ),
  },
  {
    provide: ArtifactLoader,
    inject: [ARTIFACT_REPOSITORY, WorkAccess],
    useFactory: (artifacts: ArtifactRepository, access: WorkAccess) =>
      new ArtifactLoader(artifacts, access),
  },
  {
    provide: ArtifactViewing,
    inject: [ARTIFACT_READER, WorkAccess],
    useFactory: (artifacts: ArtifactReaderPort, access: WorkAccess) =>
      new ArtifactViewing(artifacts, access),
  },
  {
    provide: LetGoArtifacts,
    inject: [ARTIFACT_REPOSITORY, TRANSACTION],
    useFactory: (artifacts: ArtifactRepository, transaction: TransactionPort) =>
      new LetGoArtifacts(artifacts, transaction),
  },
  {
    provide: ARTIFACT_FILES,
    inject: [ENV],
    useFactory: (env: Env) => new S3AttachmentStore(s3ClientsOf(env)),
  },
  {
    provide: DiscardArtifactFiles,
    inject: [ARTIFACT_FILES],
    useFactory: (files: ArtifactFilesPort) => new DiscardArtifactFiles(files),
  },

  { provide: CHAT_MARKS, useClass: DrizzleChatMarks },

  { provide: TASK_READER, useClass: DrizzleTaskReader },
  { provide: BOARD_CHANGES, useClass: DrizzleBoardChanges },
  { provide: WORK_CHANGES, useClass: DrizzleWorkChanges },

  { provide: INBOX_READER, useClass: DrizzleInboxReader },

  { provide: WORK_TITLES_READER, useClass: DrizzleWorkTitlesReader },

  {
    provide: WorkRunLabels,
    inject: [WORK_TITLES_READER, RUN_REQUESTER_LABELS],
    useFactory: (
      titles: WorkTitlesReaderPort,
      labels: RunRequesterLabelsPort,
    ) => {
      const source = new WorkRunLabels(titles);

      labels.register(source);

      return source;
    },
  },

  { provide: RUN_READER, useClass: DrizzleRunReader },

  { provide: RUNNER_TRACE_READER, useClass: DrizzleRunnerTraceReader },

  { provide: TRACED_TASK_READER, useClass: DrizzleTracedTaskReader },

  { provide: RUN_JOURNAL_READER, useClass: DrizzleRunJournalReader },

  { provide: TASK_RUN_TRAILS, useClass: DrizzleTaskRunTrails },

  { provide: ATTACHMENT_READER, useClass: DrizzleAttachmentReader },
  { provide: TASK_LOOKUP_READER, useClass: DrizzleTaskLookupReader },
  { provide: TASK_MESSAGES, useClass: DrizzleTaskMessages },
  { provide: OPEN_TASK_READER, useClass: DrizzleOpenTaskReader },
  {
    provide: DISMISSED_PROPOSAL_READER,
    useClass: DrizzleDismissedProposalReader,
  },

  {
    provide: ATTACHMENT_STORE,
    inject: [ENV],
    useFactory: (env: Env) => new S3AttachmentStore(s3ClientsOf(env)),
  },

  {
    provide: S3Readiness,
    inject: [ReadinessChecks, ENV],
    useFactory: (checks: ReadinessChecks, env: Env) => {
      const { store, bucket, keys } = s3ClientsOf(env);
      const s3 = new S3Readiness(store, bucket, keys);
      checks.register(s3);
      return s3;
    },
  },

  {
    provide: FilesLoader,
    inject: [ATTACHMENT_STORE],
    useFactory: (files: AttachmentStorePort) => new FilesLoader(files),
  },

  {
    provide: NOTE_FILES,
    inject: [ATTACHMENT_READER, ATTACHMENT_STORE],
    useFactory: (
      attachments: AttachmentReaderPort,
      files: AttachmentStorePort,
    ) => new NoteFiles(attachments, files),
  },

  {
    provide: TracesLoader,
    inject: [TRACED_TASK_READER],
    useFactory: (tasks: TracedTaskReaderPort) => new TracesLoader(tasks),
  },

  { provide: STATION_RUN_READER, useClass: DrizzleStationRunReader },

  { provide: TASK_LINE_RUNS, useClass: DrizzleTaskLineRuns },

  { provide: SENT_BACK_NOTES, useClass: DrizzleSentBackNotes },

  {
    provide: SENT_BACK_RUNS,
    inject: [SENT_BACK_NOTES, TASK_LINE_RUNS],
    useFactory: (notes: SentBackNotesPort, runs: TaskLineRunsPort) =>
      new SentBackRuns(notes, runs),
  },

  {
    provide: STATION_RUNS,
    inject: [STATION_RUN_READER, DISPATCH_REPOSITORY, CONTENT_HASH, LOGGER],
    useFactory: (
      reader: StationRunReaderPort,
      dispatches: DispatchRepository,
      hash: ContentHashPort,
      logger: LoggerPort,
    ) => new StationRuns(reader, dispatches, hash, logger),
  },

  {
    provide: CHAT_RUNS,
    inject: [DISPATCH_REPOSITORY, CHAT_REPOSITORY],
    useFactory: (dispatches: DispatchRepository, chats: ChatRepository) =>
      new ChatRuns(dispatches, chats),
  },

  {
    provide: Turns,
    inject: [
      RUN_TURNS,
      TURN_RETAKES,
      RUN_FACTS,
      RUNS,
      DISPATCH_REPOSITORY,
      TASK_REPOSITORY,
      LINE_MAPS,
      TakeTurn,
      CLOCK,
      ID_GENERATOR,
      TELEMETRY,
      LOGGER,
      ResumeTaskRun,
      ENTRIES_APART,
    ],
    useFactory: (
      turns: RunTurnsPort,
      retakes: TurnRetakesPort,
      facts: RunFactsPort,
      runs: RunsPort,
      dispatches: DispatchRepository,
      tasks: TaskRepository,
      lines: LineMapsPort,
      taking: TakeTurn,
      clock: ClockPort,
      ids: IdGeneratorPort,
      telemetry: TelemetryPort,
      logger: LoggerPort,
      resuming: ResumeTaskRun,
      apart: EntriesApartOf,
    ) =>
      new Turns(
        turns,
        retakes,
        facts,
        runs,
        dispatches,
        tasks,
        lines,
        taking,
        clock,
        ids,
        telemetry,
        logger,
        resuming,
        apart,
      ),
  },

  {
    provide: ReconcileTaskPullRequests,
    inject: [
      TASK_REPOSITORY,
      LINE_MAPS,
      PULL_REQUEST_RECONCILIATION,
      TRANSACTION,
      CLOCK,
      LOGGER,
      ENTRIES_APART,
    ],
    useFactory: (
      tasks: TaskRepository,
      lines: LineMapsPort,
      reconciliation: PullRequestReconciliationPort,
      transaction: TransactionPort,
      clock: ClockPort,
      logger: LoggerPort,
      apart: EntriesApartOf,
    ) =>
      new ReconcileTaskPullRequests(
        tasks,
        lines,
        reconciliation,
        transaction,
        clock,
        logger,
        apart,
      ),
  },

  {
    provide: ReconcileTaskPullRequestsWorker,
    inject: [ReconcileTaskPullRequests, Leadership, LOGGER],
    useFactory: (
      reconciling: ReconcileTaskPullRequests,
      leadership: Leadership,
      logger: LoggerPort,
    ) => new ReconcileTaskPullRequestsWorker(reconciling, leadership, logger),
  },

  {
    provide: OpenHeldPullRequests,
    inject: [PULL_REQUEST_OPENING_HOLDS, OpenPullRequest, CLOCK, LOGGER],
    useFactory: (
      holds: PullRequestOpeningHoldsPort,
      opening: OpenPullRequest,
      clock: ClockPort,
      logger: LoggerPort,
    ) => new OpenHeldPullRequests(holds, opening, clock, logger),
  },

  {
    provide: OpenHeldPullRequestsWorker,
    inject: [OpenHeldPullRequests, Leadership, LOGGER],
    useFactory: (
      opening: OpenHeldPullRequests,
      leadership: Leadership,
      logger: LoggerPort,
    ) => new OpenHeldPullRequestsWorker(opening, leadership, logger),
  },

  {
    provide: TurnsWorker,
    inject: [Turns, LOGGER],
    useFactory: (turns: Turns, logger: LoggerPort) =>
      new TurnsWorker(turns, logger),
  },

  {
    provide: TeamIntegrations,
    inject: [TEAM_INTEGRATIONS],
    useFactory: (integrations: TeamIntegrationsPort) =>
      new TeamIntegrations(integrations),
  },

  {
    provide: SetupStatus,
    inject: [
      WORKSPACE_CONNECTIONS,
      RUNNER_READINESS,
      HARNESS_LAUNCH,
      MODEL_KEYS,
      CONFIGURATION_AS_CODE,
    ],
    useFactory: (
      connections: WorkspaceConnectionsPort,
      runners: RunnerReadinessPort,
      harnesses: HarnessLaunchPort,
      modelKeys: ModelKeysPort,
      configuration: ConfigurationAsCodePort,
    ) =>
      new SetupStatus(
        connections,
        runners,
        harnesses,
        modelKeys,
        configuration,
      ),
  },

  {
    provide: PULL_REQUEST_CHECKS,
    inject: [CHECK_RUNS, LOGGER],
    useFactory: (checkRuns: CheckRunsPort, logger: LoggerPort) =>
      new GitHubPullRequestChecks(checkRuns, logger),
  },

  {
    provide: TASK_PULL_REQUEST_SUMMARIES,
    inject: [PULL_REQUEST_SUMMARIES],
    useFactory: (summaries: PullRequestSummariesPort) =>
      new GitHubTaskPullRequestSummaries(summaries),
  },

  {
    provide: RunCatalog,
    inject: [CATALOG],
    useFactory: (catalog: CatalogPort) => new RunCatalog(catalog),
  },

  {
    provide: ToolSources,
    inject: [BuiltInTools, IntegrationTools, RunCatalog],
    useFactory: (
      builtIns: BuiltInTools,
      integrations: IntegrationTools,
      catalog: RunCatalog,
    ) => new ToolSources(builtIns, integrations, catalog),
  },

  {
    provide: StationSkills,
    inject: [TEAM_SKILLS],
    useFactory: (skills: TeamSkillsPort) => new StationSkills(skills),
  },

  { provide: TASK_PLACEMENTS, useClass: DrizzleTaskPlacements },
  { provide: CHAT_HOLDS, useClass: DrizzleChatHolds },
  { provide: CHATS_WITHOUT_AGENT, useClass: DrizzleChatsWithoutAgent },

  { provide: TASK_BLOCKING, useClass: DrizzleTaskBlocking },

  { provide: WORK_STATIONS, useClass: DrizzleWorkStations },

  { provide: STATION_DELETION_GUARD, useClass: DrizzleStationDeletionGuard },

  {
    provide: KEPT_WORKING_COPY_STORES,
    inject: [WORKING_COPY_STORES],
    useFactory: (stores: WorkingCopyStoresPort) =>
      new RunnersKeptWorkingCopyStores(stores),
  },

  {
    provide: STATION_PLACEMENTS,
    inject: [LINE_MAPS],
    useFactory: (lines: LineMapsPort) => new StationPlacements(lines),
  },

  {
    provide: WORK_STATION_EVENTS,
    inject: [EventSubscribers, WORK_STATIONS],
    useFactory: (subscribers: EventSubscribers, stations: WorkStationsPort) => {
      subscribers.register(
        workStationSubscribers(new ProjectLineStations(stations)),
      );
      return true;
    },
  },

  {
    provide: LINE_MAPS,
    inject: [LINES, WORKING_COPY_STORES],
    useFactory: (lines: LinesPort, stores: WorkingCopyStoresPort) =>
      new LinesLineMaps(lines, stores),
  },

  {
    provide: STORED_LINES,
    inject: [LINES],
    useFactory: (lines: LinesPort) => new StoredLines(lines),
  },

  {
    provide: STATION_VARIANTS,
    inject: [LINES_STATION_VARIANTS],
    useFactory: (variants: LinesStationVariantsPort) =>
      new LinesStationVariants(variants),
  },

  {
    provide: VariantLines,
    inject: [STATION_VARIANTS, CandidateLines, CONTENT_HASH, LOGGER],
    useFactory: (
      variants: StationVariantsPort,
      candidates: CandidateLines,
      hash: ContentHashPort,
      logger: LoggerPort,
    ) => new VariantLines(variants, candidates, hash, logger),
  },

  {
    provide: LineLoader,
    inject: [WorkAccess, LINE_MAPS],
    useFactory: (access: WorkAccess, lines: LineMapsPort) =>
      new LineLoader(access, lines),
  },

  {
    provide: AgentTags,
    inject: [AGENTS, WorkAccess],
    useFactory: (agents: AgentsPort, access: WorkAccess) =>
      new AgentTags(agents, access),
  },

  {
    provide: MessageSending,
    inject: [
      TASK_REPOSITORY,
      LINE_MAPS,
      DispatchTask,
      CLOCK,
      FilesLoader,
      WorkAccess,
      DraftSending,
      RUN_FACTS,
      ID_GENERATOR,
      TASK_LINE_RUNS,
      PROCESSED_EVENTS,
      AgentTags,
    ],
    useFactory: (
      tasks: TaskRepository,
      lines: LineMapsPort,
      dispatch: DispatchTask,
      clock: ClockPort,
      files: FilesLoader,
      access: WorkAccess,
      drafts: DraftSending,
      facts: RunFactsPort,
      ids: IdGeneratorPort,
      runs: TaskLineRunsPort,
      processed: ProcessedEventsPort,
      tags: AgentTags,
    ) =>
      new MessageSending(
        tasks,
        lines,
        dispatch,
        clock,
        files,
        access,
        drafts,
        facts,
        ids,
        runs,
        processed,
        tags,
      ),
  },

  {
    provide: HAPPENING_ORIGINS,
    inject: [DrizzleAgentCausedTasks, DrizzleCorrelatedTasks, LINE_MAPS],
    useFactory: (
      tasks: AgentCausedTasksPort,
      correlated: CorrelatedTasksPort,
      lines: LineMapsPort,
    ) => new HappeningOrigins(tasks, correlated, lines),
  },

  DrizzleAgentCausedTasks,
  DrizzleCorrelatedTasks,

  {
    provide: HAPPENING_REACTIONS,
    inject: [
      TASK_REPOSITORY,
      TASK_PLACEMENTS,
      LINE_MAPS,
      DispatchTask,
      TRANSACTION,
      CLOCK,
      ID_GENERATOR,
      MEMBER_DIRECTORY,
      ATTACHMENT_STORE,
      PROCESSED_EVENTS,
      LOGGER,
      CHAT_REPOSITORY,
      WorkAccess,
      HARNESS_LAUNCH,
      DispatchChat,
      CHANNEL_NOTICES,
      RUN_FACTS,
      PULL_REQUEST_REVIEW_LOCKS,
      PULL_REQUESTS,
      AGENTS,
      NamedAgents,
      CHAT_REPLIES,
      PERSON_READER,
      AgentTags,
      LineAgents,
    ],
    useFactory: (
      tasks: TaskRepository,
      placements: TaskPlacementsPort,
      lines: LineMapsPort,
      dispatch: DispatchTask,
      transaction: TransactionPort,
      clock: ClockPort,
      ids: IdGeneratorPort,
      members: MemberDirectoryPort,
      files: AttachmentStorePort,
      processedEvents: ProcessedEventsPort,
      logger: LoggerPort,
      chats: ChatRepository,
      access: WorkAccess,
      launch: HarnessLaunchPort,
      chatDispatch: DispatchChat,
      channelNotices: ChannelNoticesPort,
      runFacts: RunFactsPort,
      reviewLocks: PullRequestReviewLocksPort,
      pullRequests: PullRequestPort,
      agents: AgentsPort,
      namedAgents: NamedAgents,
      chatReplies: ChatRepliesPort,
      people: PersonReaderPort,
      tags: AgentTags,
      lineAgents: LineAgents,
    ) =>
      new ReactToHappenings(
        tasks,
        placements,
        lines,
        dispatch,
        transaction,
        clock,
        ids,
        members,
        files,
        processedEvents,
        logger,
        new ChannelChats(
          chats,
          lines,
          members,
          access,
          launch,
          launch.defaultHarness(),
          channelNotices,
          logger,
          new AgentThreads(
            agents,
            namedAgents,
            chats,
            lines,
            access,
            new ContinueChat(chats, chatDispatch, clock),
            chatDispatch,
            clock,
            ids,
            new ThreadWords(chatReplies, agents, people),
          ),
          new ContinueChat(chats, chatDispatch, clock),
        ),
        runFacts,
        access,
        reviewLocks,
        pullRequests,
        tags,
        lineAgents,
      ),
  },

  {
    provide: ReconcileSetup,
    inject: [
      TASK_REPOSITORY,
      LINE_MAPS,
      SetupStatus,
      CLOCK,
      LOGGER,
      TRANSACTION,
    ],
    useFactory: (
      tasks: TaskRepository,
      lines: LineMapsPort,
      setup: SetupStatus,
      clock: ClockPort,
      logger: LoggerPort,
      transaction: TransactionPort,
    ) => new ReconcileSetup(tasks, lines, setup, clock, logger, transaction),
  },
  {
    provide: RunLoader,
    inject: [RUN_LEASES, DISPATCH_REPOSITORY, TASK_REPOSITORY],
    useFactory: (
      leases: RunLeasesPort,
      dispatches: DispatchRepository,
      tasks: TaskRepository,
    ) => new RunLoader(leases, dispatches, tasks),
  },

  {
    provide: ConversationLoader,
    inject: [TASK_REPOSITORY, LINE_MAPS, WorkAccess],
    useFactory: (
      tasks: TaskRepository,
      lines: LineMapsPort,
      access: WorkAccess,
    ) => new ConversationLoader(tasks, lines, access),
  },

  {
    provide: RunTraces,
    inject: [EFFECTS, DISPATCH_REPOSITORY, CHAT_REPOSITORY, RUN_MARKS],
    useFactory: (
      effects: EffectsPort,
      dispatches: DispatchRepository,
      chats: ChatRepository,
      marks: RunMarksPort,
    ) => new RunTraces(effects, dispatches, chats, marks),
  },

  {
    provide: SecondTries,
    inject: [RUN_FACTS, RunTraces],
    useFactory: (runs: RunFactsPort, traces: RunTraces) =>
      new SecondTries(runs, traces),
  },

  {
    provide: QUESTION_RUNS,
    inject: [TASK_REPOSITORY, RunTraces],
    useFactory: (tasks: TaskRepository, traces: RunTraces) =>
      new QuestionRuns(tasks, traces),
  },

  {
    provide: MainChatStandIns,
    inject: [MAIN_CHATS, TRANSACTION],
    useFactory: (mains: MainChatsPort, transaction: TransactionPort) =>
      new MainChatStandIns(mains, transaction),
  },

  { provide: MAIN_CHATS, useClass: DrizzleMainChats },

  {
    provide: RunWorks,
    inject: [
      RUN_LEASES,
      RUNS,
      TASK_REPOSITORY,
      CHAT_REPOSITORY,
      LINE_MAPS,
      DISPATCH_REPOSITORY,
      REPOSITORY_SETTINGS,
      CLOCK,
      NamedAgents,
      RunTraces,
      MainChatStandIns,
    ],
    useFactory: (
      leases: RunLeasesPort,
      runCommands: RunsPort,
      tasks: TaskRepository,
      chats: ChatRepository,
      lines: LineMapsPort,
      dispatches: DispatchRepository,
      settings: RepositorySettingsPort,
      clock: ClockPort,
      agents: NamedAgents,
      traces: RunTraces,
      standIns: MainChatStandIns,
    ) =>
      new RunWorks(
        leases,
        runCommands,
        tasks,
        chats,
        lines,
        dispatches,
        settings,
        clock,
        agents,
        traces,
        standIns,
      ),
  },

  {
    provide: BASE_BUILD_FETCHES,
    inject: [RUNNER_AUTHENTICATOR, BASE_BUILDS, CLOCK],
    useFactory: (
      authenticator: RunnerAuthenticatorPort,
      builds: BaseBuildsPort,
      clock: ClockPort,
    ) => new RunnersBaseBuildFetches(authenticator, builds, clock),
  },

  {
    provide: CarryBaseGitCall,
    inject: [
      BASE_BUILD_FETCHES,
      LINE_MAPS,
      WORKSPACE_CONNECTIONS,
      REPOSITORY_GIT,
    ],
    useFactory: (
      builds: BaseBuildFetchesPort,
      lines: LineMapsPort,
      workspaces: WorkspaceConnectionsPort,
      git: RepositoryGitPort,
    ) => new CarryBaseGitCall(builds, lines, workspaces, git),
  },

  { provide: PUSH_ANSWERS, useClass: DrizzlePushAnswers },
  {
    provide: PULL_REQUESTS_BEING_OPENED,
    useClass: DrizzlePullRequestsBeingOpened,
  },
  {
    provide: LaterPushHook,
    inject: [
      TASK_REPOSITORY,
      TASK_VIEWS,
      LIFECYCLE_HOOKS,
      PUSH_ANSWERS,
      PULL_REQUESTS_BEING_OPENED,
      PULL_REQUESTS,
      PULL_REQUEST_SUMMARIES,
      REPOSITORY_CONTENTS,
      REPOSITORY_SETTINGS,
      CLOCK,
      LOGGER,
    ],
    useFactory: (
      tasks: TaskRepository,
      taskViews: TaskViewsPort,
      hooks: LifecycleHooksPort,
      answers: PushAnswersPort,
      openings: PullRequestsBeingOpenedPort,
      pullRequests: PullRequestPort,
      summaries: PullRequestSummariesPort,
      contents: RepositoryContentsPort,
      settings: RepositorySettingsPort,
      clock: ClockPort,
      logger: LoggerPort,
    ) =>
      new LaterPushHook(
        tasks,
        taskViews,
        hooks,
        answers,
        openings,
        pullRequests,
        summaries,
        contents,
        settings,
        clock,
        logger,
      ),
  },
  {
    provide: PushFiles,
    inject: [RunWorks, LaterPushHook],
    useFactory: (works: RunWorks, hook: LaterPushHook) =>
      new PushFiles(works, hook),
  },

  {
    provide: CarryGitCall,
    inject: [
      RunWorks,
      WORKSPACE_CONNECTIONS,
      REPOSITORY_GIT,
      REVIEW_WORK_ACCESS,
      RUNNER_LEASES,
      RECEIVE_PACK,
      LaterPushHook,
      CLOCK,
      LOGGER,
    ],
    useFactory: (
      works: RunWorks,
      workspaces: WorkspaceConnectionsPort,
      git: RepositoryGitPort,
      checking: ReviewWorkAccessPort,
      leases: RunnerLeasesPort,
      receivePack: ReceivePackPort,
      laterPushes: LaterPushHook,
      clock: ClockPort,
      logger: LoggerPort,
    ) =>
      new CarryGitCall(
        works,
        workspaces,
        git,
        checking,
        leases,
        receivePack,
        laterPushes,
        clock,
        logger,
      ),
  },

  { provide: RECEIVE_PACK, useClass: GitReceivePack },

  {
    provide: ChatLoader,
    inject: [CHAT_REPOSITORY, WorkAccess],
    useFactory: (chats: ChatRepository, access: WorkAccess) =>
      new ChatLoader(chats, access),
  },

  {
    provide: DispatchChat,
    inject: [
      ID_GENERATOR,
      HARNESS_LAUNCH,
      TRACE_PARENT,
      TEAM_DIRECTORY,
      LINE_MAPS,
      WORKING_COPY_STORES,
      CLOCK,
      TEAM_MEMORIES,
      LOGGER,
      SAVEPOINT,
      ChatToolExtensions,
      NamedAgents,
    ],
    useFactory: (
      ids: IdGeneratorPort,
      launch: HarnessLaunchPort,
      tracing: TraceParentPort,
      teams: TeamDirectoryPort,
      lines: LineMapsPort,
      stores: WorkingCopyStoresPort,
      clock: ClockPort,
      memories: TeamMemoriesPort,
      logger: LoggerPort,
      savepoint: SavepointPort,
      extensions: ChatToolExtensions,
      agents: NamedAgents,
    ) =>
      new DispatchChat(
        ids,
        launch,
        tracing,
        teams,
        lines,
        stores,
        clock,
        memories,
        logger,
        savepoint,
        extensions,
        agents,
      ),
  },

  {
    provide: NamedAgents,
    inject: [
      AGENTS,
      LINE_MAPS,
      PERSON_READER,
      TEAM_DIRECTORY,
      TEAM_INTEGRATIONS,
      CHAT_READER,
    ],
    useFactory: (
      agents: AgentsPort,
      lines: LineMapsPort,
      people: PersonReaderPort,
      teams: TeamDirectoryPort,
      integrations: TeamIntegrationsPort,
      chats: ChatReaderPort,
    ) => new NamedAgents(agents, lines, people, teams, integrations, chats),
  },

  {
    provide: AgentInbox,
    inject: [
      CHAT_REPOSITORY,
      AGENTS,
      Notices,
      TEAM_DIRECTORY,
      PERSON_READER,
      CLOCK,
      GOAL_REPOSITORY,
    ],
    useFactory: (
      chats: ChatRepository,
      agents: AgentsPort,
      notices: Notices,
      teams: TeamDirectoryPort,
      people: PersonReaderPort,
      clock: ClockPort,
      goals: GoalRepository,
    ) => new AgentInbox(chats, agents, notices, teams, people, clock, goals),
  },

  {
    provide: AgentChats,
    inject: [
      CHAT_REPOSITORY,
      DispatchChat,
      ID_GENERATOR,
      CLOCK,
      TRANSACTION,
      LOGGER,
      NamedAgents,
      PERSON_READER,
      WAKE_UPS,
    ],
    useFactory: (
      chats: ChatRepository,
      dispatch: DispatchChat,
      ids: IdGeneratorPort,
      clock: ClockPort,
      transaction: TransactionPort,
      logger: LoggerPort,
      agents: NamedAgents,
      people: PersonReaderPort,
      wakeUps: WakeUpsPort,
    ) =>
      new AgentChats(
        chats,
        dispatch,
        ids,
        clock,
        transaction,
        logger,
        agents,
        people,
        wakeUps,
      ),
  },

  {
    provide: AttachmentCopies,
    inject: [ATTACHMENT_STORE],
    useFactory: (store: AttachmentStorePort) => new AttachmentCopies(store),
  },

  {
    provide: CreateTaskFromProposal,
    inject: [
      CHAT_REPOSITORY,
      TASK_PROPOSAL_SETS,
      LINE_MAPS,
      TASK_PLACEMENTS,
      CreateTask,
      AttachmentCopies,
      ID_GENERATOR,
      CLOCK,
      REPOSITORY_SETTINGS,
      TASK_REPOSITORY,
      TRANSACTION,
      AGENTS,
    ],
    useFactory: (
      chats: ChatRepository,
      proposalSets: TaskProposalSetRepository,
      lines: LineMapsPort,
      placements: TaskPlacementsPort,
      createTask: CreateTask,
      copies: AttachmentCopies,
      ids: IdGeneratorPort,
      clock: ClockPort,
      settings: RepositorySettingsPort,
      tasks: TaskRepository,
      transaction: TransactionPort,
      agents: AgentsPort,
    ) =>
      new CreateTaskFromProposal(
        chats,
        proposalSets,
        lines,
        placements,
        createTask,
        copies,
        ids,
        clock,
        settings,
        tasks,
        transaction,
        agents,
      ),
  },

  { provide: TRACE_PARENT, useClass: HashedTraceParent },

  {
    provide: RunsHarnessCatalogue,
    inject: [HARNESS_LAUNCH],
    useFactory: (launch: HarnessLaunchPort) => new RunsHarnessCatalogue(launch),
  },

  {
    provide: RunFiles,
    inject: [RUN_FILES, FilesLoader],
    useFactory: (sources: RunFilesPort, files: FilesLoader) => {
      const runFiles = new RunFiles(files);

      sources.register(runFiles);

      return runFiles;
    },
  },

  { provide: CONTENT_HASH, useClass: Sha256ContentHash },

  { provide: SAVEPOINT, useExisting: DrizzleContext },

  {
    provide: DispatchTask,
    inject: [
      ID_GENERATOR,
      RunsHarnessCatalogue,
      HARNESS_LAUNCH,
      TRACE_PARENT,
      BUILT_IN_SKILLS,
      StationSkills,
      TeamIntegrations,
      TASK_DECISIONS,
      RunCatalog,
      STATION_PROFILES,
      TEAM_MEMORIES,
      TouchedFiles,
      LOGGER,
      SAVEPOINT,
      CONTENT_HASH,
      BOUND_SECRETS,
      INSTALLATION_PERMISSIONS,
      LINE_MAPS,
      WORKSPACE_CONNECTIONS,
      STATION_MEMORIES,
    ],
    useFactory: (
      ids: IdGeneratorPort,
      harnesses: RunsHarnessCatalogue,
      launch: HarnessLaunchPort,
      tracing: TraceParentPort,
      skills: BuiltInSkillsPort,
      teamSkills: StationSkills,
      integrations: TeamIntegrations,
      decisions: TaskDecisionsPort,
      catalog: RunCatalog,
      profiles: StationProfilesPort,
      memories: TeamMemoriesPort,
      touched: TouchedFiles,
      logger: LoggerPort,
      savepoint: SavepointPort,
      hash: ContentHashPort,
      bound: BoundSecretsPort,
      permissions: InstallationPermissionsPort,
      lines: LineMapsPort,
      connections: WorkspaceConnectionsPort,
      stationMemories: StationMemoriesPort,
    ) =>
      new DispatchTask(
        ids,
        harnesses,
        launch,
        tracing,
        skills,
        teamSkills,
        integrations,
        decisions,
        catalog,
        profiles,
        memories,
        touched,
        logger,
        savepoint,
        hash,
        bound,
        permissions,
        lines,
        connections,
        stationMemories,
      ),
  },

  {
    provide: STATION_TRIALS,
    inject: [
      RUN_FACTS,
      DISPATCH_REPOSITORY,
      TASK_REPOSITORY,
      CandidateLines,
      RunsHarnessCatalogue,
      HARNESS_LAUNCH,
      BUILT_IN_SKILLS,
      StationSkills,
      RunCatalog,
      STATION_PROFILES,
      CONTENT_HASH,
      BOUND_SECRETS,
      TeamIntegrations,
      MEMORIES_BRIEFED_BEFORE,
      ATTACHMENT_STORE,
      TRACE_PARENT,
      RUN_EVIDENCE,
      CLOCK,
      WORKSPACE_CONNECTIONS,
      STATION_MEMORIES,
      TouchedFiles,
      RUN_JOURNALS,
    ],
    useFactory: (
      facts: RunFactsPort,
      dispatches: DispatchRepository,
      tasks: TaskRepository,
      candidates: CandidateLines,
      harnesses: RunsHarnessCatalogue,
      launch: HarnessLaunchPort,
      skills: BuiltInSkillsPort,
      teamSkills: StationSkills,
      catalog: RunCatalog,
      profiles: StationProfilesPort,
      hash: ContentHashPort,
      bound: BoundSecretsPort,
      integrations: TeamIntegrations,
      memories: MemoriesBriefedBeforePort,
      files: AttachmentStorePort,
      tracing: TraceParentPort,
      evidence: RunEvidencePort,
      clock: ClockPort,
      connections: WorkspaceConnectionsPort,
      stationMemories: StationMemoriesPort,
      touched: TouchedFiles,
      journals: RunJournalsPort,
    ) =>
      new StationTrials(
        facts,
        dispatches,
        tasks,
        candidates,
        new StationOrdering(
          harnesses,
          launch,
          skills,
          teamSkills,
          catalog,
          profiles,
          hash,
          bound,
          connections,
          stationMemories,
        ),
        integrations,
        memories,
        files,
        tracing,
        evidence,
        clock,
        touched,
        journals,
      ),
  },

  {
    provide: CandidateLines,
    inject: [
      LINE_MAPS,
      RunCatalog,
      RunsHarnessCatalogue,
      HARNESS_LAUNCH,
      BUILT_IN_SKILLS,
      StationSkills,
      STATION_PROFILES,
      CONTENT_HASH,
      BOUND_SECRETS,
      WORKSPACE_CONNECTIONS,
      STATION_MEMORIES,
    ],
    useFactory: (
      lines: LineMapsPort,
      catalog: RunCatalog,
      harnesses: RunsHarnessCatalogue,
      launch: HarnessLaunchPort,
      skills: BuiltInSkillsPort,
      teamSkills: StationSkills,
      profiles: StationProfilesPort,
      hash: ContentHashPort,
      bound: BoundSecretsPort,
      connections: WorkspaceConnectionsPort,
      stationMemories: StationMemoriesPort,
    ) =>
      new CandidateLines(
        lines,
        new StationOrdering(
          harnesses,
          launch,
          skills,
          teamSkills,
          catalog,
          profiles,
          hash,
          bound,
          connections,
          stationMemories,
        ),
      ),
  },

  {
    provide: STATION_CONFIG_CANDIDATES,
    inject: [CandidateLines, TeamIntegrations, CONTENT_HASH, STATION_MEMORIES],
    useFactory: (
      candidates: CandidateLines,
      integrations: TeamIntegrations,
      hash: ContentHashPort,
      memories: StationMemoriesPort,
    ) => new StationConfigCandidates(candidates, integrations, hash, memories),
  },

  {
    provide: TRIALABLE_RUNS,
    inject: [RUN_FACTS, TRIAL_FACTS, STATION_RUN_READER, LINE_MAPS],
    useFactory: (
      runs: RunFactsPort,
      trials: TrialFactsPort,
      stationRuns: StationRunReaderPort,
      lines: LineMapsPort,
    ) => new TrialableRuns(runs, trials, stationRuns, lines),
  },

  { provide: TRIAL_FACTS, useClass: DrizzleTrialFacts },

  TraceScopes,

  { provide: TRACE_SCOPES, useExisting: TraceScopes },

  {
    provide: FollowedTasks,
    inject: [FOLLOWED_TASKS_READER, TASK_READER, LINE_MAPS, SAVEPOINT, LOGGER],
    useFactory: (
      followed: FollowedTasksReaderPort,
      tasks: TaskReaderPort,
      lines: LineMapsPort,
      savepoint: SavepointPort,
      logger: LoggerPort,
    ) => new FollowedTasks(followed, tasks, lines, savepoint, logger),
  },

  { provide: FOLLOWED_TASKS_READER, useClass: DrizzleFollowedTasksReader },

  { provide: AGENT_TASKS_READER, useClass: DrizzleAgentTasksReader },

  {
    provide: StartAgentTasks,
    inject: [
      CHAT_REPOSITORY,
      AGENTS,
      LINE_MAPS,
      PERSON_READER,
      AGENT_TASKS_READER,
      TASK_REPOSITORY,
      AttachmentCopies,
      CLOCK,
      TRANSACTION,
      GOAL_REPOSITORY,
      GOAL_PROGRESS,
    ],
    useFactory: (
      chats: ChatRepository,
      agents: AgentsPort,
      lines: LineMapsPort,
      people: PersonReaderPort,
      own: AgentTasksReaderPort,
      tasks: TaskRepository,
      copies: AttachmentCopies,
      clock: ClockPort,
      transaction: TransactionPort,
      goals: GoalRepository,
      progress: GoalProgressPort,
    ) =>
      new StartAgentTasks(
        chats,
        agents,
        lines,
        people,
        own,
        new ChatTaskProposer(chats, lines, tasks, copies, clock, transaction),
        clock,
        goals,
        progress,
      ),
  },

  {
    provide: ChangeTasksOnRequest,
    inject: [
      CHAT_REPOSITORY,
      AGENTS,
      PERSON_READER,
      TASK_REPOSITORY,
      LINE_MAPS,
      WorkAccess,
      HandMoving,
      LineResuming,
      RUNS,
      TakeTurn,
      RUN_FACTS,
      ID_GENERATOR,
      TRANSACTION,
      CLOCK,
    ],
    useFactory: (
      chats: ChatRepository,
      agents: AgentsPort,
      people: PersonReaderPort,
      tasks: TaskRepository,
      lines: LineMapsPort,
      access: WorkAccess,
      moving: HandMoving,
      resuming: LineResuming,
      runs: RunsPort,
      turns: TakeTurn,
      facts: RunFactsPort,
      ids: IdGeneratorPort,
      transaction: TransactionPort,
      clock: ClockPort,
    ) =>
      new ChangeTasksOnRequest(
        chats,
        agents,
        people,
        tasks,
        lines,
        access,
        moving,
        resuming,
        runs,
        turns,
        facts,
        ids,
        transaction,
        clock,
      ),
  },

  {
    provide: ChatToolExtensions,
    inject: [
      CHAT_REPOSITORY,
      CHAT_READER,
      NOTEBOOKS,
      ROUTINES,
      CHAT_REPLIES,
      PERSON_READER,
      TRANSACTION,
      CLOCK,
      TaskQuestions,
      StartAgentTasks,
      ARTIFACT_READER,
      ATTACHMENT_STORE,
      DISMISSED_PROPOSAL_READER,
      AgentGoals,
      SteerGoalTasks,
      FollowedTasks,
      ChangeTasksOnRequest,
    ],
    useFactory: (
      chats: ChatRepository,
      chatReader: ChatReaderPort,
      notebooks: NotebooksPort,
      routines: RoutinesPort,
      replies: ChatRepliesPort,
      people: PersonReaderPort,
      transaction: TransactionPort,
      clock: ClockPort,
      questions: TaskQuestions,
      ownTasks: StartAgentTasks,
      artifacts: ArtifactReaderPort,
      files: AttachmentStorePort,
      dismissed: DismissedProposalReaderPort,
      agentGoals: AgentGoals,
      steering: SteerGoalTasks,
      followedTasks: FollowedTasks,
      changing: ChangeTasksOnRequest,
    ) => {
      const extensions = new ChatToolExtensions(chats);

      extensions.register(new UpdateNotebookTool(notebooks));
      extensions.register(
        new SearchConversationTool(chats, chatReader, replies, people),
      );
      extensions.register(
        new ReadArtifactTool(chats, chatReader, artifacts, files),
      );
      extensions.register(new PlanWakeUpTool(routines, chats, clock));
      extensions.register(new StayQuietTool(chats, transaction));
      extensions.register(new AnswerTaskTool(chats, questions, followedTasks));
      extensions.register(new StartTaskTool(ownTasks));
      extensions.register(new ChangeTaskTool(changing));
      extensions.register(new DismissedProposalsTool(chats, dismissed));
      extensions.register(new ProposeGoalTool(agentGoals));
      extensions.register(new GoalsTool(agentGoals));
      extensions.register(new ChangeGoalTool(agentGoals));
      extensions.register(new FinishGoalTool(agentGoals));
      extensions.register(new SteerTaskTool(steering));

      return extensions;
    },
  },

  { provide: CHAT_TOOL_EXTENSIONS, useExisting: ChatToolExtensions },

  { provide: CHAT_REPLIES, useClass: DrizzleChatReplies },

  {
    provide: SessionRenewals,
    inject: [
      CHAT_REPOSITORY,
      DispatchChat,
      NamedAgents,
      NOTEBOOKS,
      RUN_JOURNAL_READER,
      RUN_JOURNAL_READINGS,
      TRANSACTION,
      CLOCK,
      LOGGER,
    ],
    useFactory: (
      chats: ChatRepository,
      dispatch: DispatchChat,
      agents: NamedAgents,
      notebooks: NotebooksPort,
      journals: RunJournalReaderPort,
      readings: RunJournalReadingsPort,
      transaction: TransactionPort,
      clock: ClockPort,
      logger: LoggerPort,
    ) =>
      new SessionRenewals(
        chats,
        dispatch,
        agents,
        notebooks,
        journals,
        readings,
        transaction,
        clock,
        logger,
      ),
  },

  {
    provide: TaskQuestions,
    inject: [
      TASK_REPOSITORY,
      CHAT_REPOSITORY,
      LINE_MAPS,
      AGENTS,
      WAKE_UPS,
      DispatchTask,
      TRANSACTION,
      CLOCK,
      PERSON_READER,
      RunTraces,
      SecondTries,
    ],
    useFactory: (
      tasks: TaskRepository,
      chats: ChatRepository,
      lines: LineMapsPort,
      agents: AgentsPort,
      wakeUps: WakeUpsPort,
      dispatch: DispatchTask,
      transaction: TransactionPort,
      clock: ClockPort,
      people: PersonReaderPort,
      traces: RunTraces,
      tries: SecondTries,
    ) =>
      new TaskQuestions(
        tasks,
        chats,
        lines,
        agents,
        wakeUps,
        dispatch,
        transaction,
        clock,
        people,
        traces,
        tries,
      ),
  },

  {
    provide: LookBackAtTasks,
    inject: [
      TASK_REPOSITORY,
      LINE_MAPS,
      AGENTS,
      WAKE_UPS,
      CHAT_REPOSITORY,
      GOAL_REPOSITORY,
      GoalNews,
      TRANSACTION,
      CLOCK,
    ],
    useFactory: (
      tasks: TaskRepository,
      lines: LineMapsPort,
      agents: AgentsPort,
      wakeUps: WakeUpsPort,
      chats: ChatRepository,
      goals: GoalRepository,
      news: GoalNews,
      transaction: TransactionPort,
      clock: ClockPort,
    ) =>
      new LookBackAtTasks(
        tasks,
        lines,
        agents,
        wakeUps,
        chats,
        goals,
        news,
        transaction,
        clock,
      ),
  },

  {
    provide: OfferNamingAgents,
    inject: [WORKSPACE_DIRECTORY, TEAM_DIRECTORY, AgentInbox, TRANSACTION],
    useFactory: (
      workspaces: WorkspaceDirectoryPort,
      teams: TeamDirectoryPort,
      inbox: AgentInbox,
      transaction: TransactionPort,
    ) => new OfferNamingAgents(workspaces, teams, inbox, transaction),
  },

  {
    provide: OfferNamingAgentsWorker,
    inject: [OfferNamingAgents, Leadership, LOGGER],
    useFactory: (
      offers: OfferNamingAgents,
      leadership: Leadership,
      logger: LoggerPort,
    ) => new OfferNamingAgentsWorker(offers, leadership, logger),
  },

  {
    provide: ReleaseSuspendedHolds,
    inject: [
      CHAT_HOLDS,
      SUSPENDED_MEMBERS,
      TASK_REPOSITORY,
      LINE_MAPS,
      LineResuming,
      TRANSACTION,
    ],
    useFactory: (
      holds: ChatHoldsPort,
      members: SuspendedMembersPort,
      tasks: TaskRepository,
      lines: LineMapsPort,
      resuming: LineResuming,
      transaction: TransactionPort,
    ) =>
      new ReleaseSuspendedHolds(
        holds,
        members,
        tasks,
        lines,
        resuming,
        transaction,
      ),
  },

  {
    provide: ReleaseSuspendedHoldsWorker,
    inject: [ReleaseSuspendedHolds, Leadership, LOGGER],
    useFactory: (
      holds: ReleaseSuspendedHolds,
      leadership: Leadership,
      logger: LoggerPort,
    ) => new ReleaseSuspendedHoldsWorker(holds, leadership, logger),
  },

  {
    provide: LeaveQuestionsWorker,
    inject: [TaskQuestions, Leadership, LOGGER],
    useFactory: (
      questions: TaskQuestions,
      leadership: Leadership,
      logger: LoggerPort,
    ) => new LeaveQuestionsWorker(questions, leadership, logger),
  },

  {
    provide: RenewQuietSessionsWorker,
    inject: [SessionRenewals, Leadership, LOGGER],
    useFactory: (
      renewals: SessionRenewals,
      leadership: Leadership,
      logger: LoggerPort,
    ) => new RenewQuietSessionsWorker(renewals, leadership, logger),
  },

  {
    provide: AgentWakeUps,
    inject: [
      CHAT_REPOSITORY,
      DispatchChat,
      WAKE_UPS,
      AGENT_SPENDING,
      RUNS,
      MainChatStandIns,
      TRANSACTION,
      CLOCK,
      AgentChats,
      TASK_REPOSITORY,
    ],
    useFactory: (
      chats: ChatRepository,
      dispatch: DispatchChat,
      wakeUps: WakeUpsPort,
      spending: AgentSpendingPort,
      runs: RunsPort,
      standIns: MainChatStandIns,
      transaction: TransactionPort,
      clock: ClockPort,
      agentChats: AgentChats,
      tasks: TaskRepository,
    ) =>
      new AgentWakeUps(
        chats,
        dispatch,
        wakeUps,
        spending,
        runs,
        standIns,
        transaction,
        clock,
        agentChats,
        tasks,
      ),
  },

  {
    provide: HistoryAccesses,
    inject: [RUN_LEASES, DISPATCH_REPOSITORY, TraceScopes],
    useFactory: (
      leases: RunLeasesPort,
      dispatches: DispatchRepository,
      scopes: TraceScopes,
    ) => new HistoryAccesses(leases, dispatches, scopes),
  },

  {
    provide: StationRunHistories,
    inject: [
      STATION_RUN_READER,
      RUN_USAGES,
      RUN_CONNECTIONS,
      RUN_JOURNAL_READINGS,
    ],
    useFactory: (
      stations: StationRunReaderPort,
      usages: RunUsageReaderPort,
      connections: RunConnectionsPort,
      readings: RunJournalReadingsPort,
    ) => new StationRunHistories(stations, usages, connections, readings),
  },

  { provide: STATION_HISTORY, useExisting: StationRunHistories },

  {
    provide: TASK_RUN_OUTPUTS,
    inject: [
      TASK_HISTORY,
      RUN_FACTS,
      RUN_JOURNAL_READER,
      RUN_JOURNAL_READINGS,
      STORED_LINES,
    ],
    useFactory: (
      history: TaskHistoryPort,
      facts: RunFactsPort,
      journals: RunJournalReaderPort,
      readings: RunJournalReadingsPort,
      lines: StoredLinesPort,
    ) => new TaskRunOutputs(history, facts, journals, readings, lines),
  },

  {
    provide: TouchedFiles,
    inject: [
      RUN_JOURNAL_READER,
      PULL_REQUESTS,
      LOGGER,
      CLOCK,
      RUN_JOURNAL_READINGS,
    ],
    useFactory: (
      journals: RunJournalReaderPort,
      pullRequests: PullRequestPort,
      logger: LoggerPort,
      clock: ClockPort,
      readings: RunJournalReadingsPort,
    ) => new TouchedFiles(journals, pullRequests, logger, clock, readings),
  },

  {
    provide: SeenBlockers,
    inject: [TASK_REPOSITORY, LINE_MAPS, WorkAccess],
    useFactory: (
      tasks: TaskRepository,
      lines: LineMapsPort,
      access: WorkAccess,
    ) => new SeenBlockers(tasks, lines, access),
  },

  {
    provide: LineAgents,
    inject: [AGENTS, MEMBER_DIRECTORY, WorkAccess],
    useFactory: (
      agents: AgentsPort,
      members: MemberDirectoryPort,
      access: WorkAccess,
    ) => new LineAgents(agents, members, access),
  },

  {
    provide: CreateTask,
    inject: [
      TASK_REPOSITORY,
      DispatchTask,
      TRANSACTION,
      FilesLoader,
      GOAL_REPOSITORY,
      LineAgents,
    ],
    useFactory: (
      tasks: TaskRepository,
      dispatch: DispatchTask,
      transaction: TransactionPort,
      files: FilesLoader,
      goals: GoalRepository,
      lineAgents: LineAgents,
    ) => new CreateTask(tasks, dispatch, transaction, files, goals, lineAgents),
  },

  {
    provide: IntegrationTaskViews,
    inject: [LINE_MAPS, CHAT_MARKS],
    useFactory: (lines: LineMapsPort, chatMarks: ChatMarksPort) =>
      new IntegrationTaskViews(lines, chatMarks),
  },

  {
    provide: OutsideTaskNotices,
    inject: [IntegrationTaskViews, TASK_NOTICES],
    useFactory: (taskViews: IntegrationTaskViews, notices: TaskNoticesPort) =>
      new OutsideTaskNotices(taskViews, notices),
  },

  {
    provide: WORK_EVENTS,
    inject: [
      PayloadTypes,
      IntegrationEventMappers,
      ChangeNotices,
      EventSubscribers,
      EventProjections,
      ID_GENERATOR,
      CLOCK,
      CreateTaskFromProposal,
      ReconcileSetup,
      TASK_REPOSITORY,
      OutsideTaskNotices,
      LINE_MAPS,
      CHAT_REPOSITORY,
      DispatchTask,
      DispatchChat,
      TRANSACTION,
      ToolUsedHooks,
      Notices,
      CHANNEL_NOTICES,
      INBOX_REQUEST_REPOSITORY,
      TASK_DRAFT_STATES,
      TEAM_WELCOMES,
      RUNS,
      DISPATCH_REPOSITORY,
      RunRouting,
      RUN_JOURNAL_READER,
      TakeTurn,
      RUN_JOURNAL_READINGS,
      TASK_PLACEMENTS,
      NOTICE_REPOSITORY,
      TEAM_NOTICES,
      ResumeTaskRun,
      SANDBOX_RETIREMENT,
      PULL_REQUESTS,
      SetupStatus,
      INBOX_REQUESTS,
      TASK_PROPOSAL_SETS,
      HOST_OUTAGES,
      VariantLines,
      EFFECTS,
      GONE_ARCHIVE_HOLDERS,
      TEAM_DIRECTORY,
      AgentChats,
      LetGoArtifacts,
      FollowGoals,
      DiscardArtifactFiles,
      AGENTS,
      SessionRenewals,
      AgentWakeUps,
      CHAT_REPLIES,
      AgentInbox,
      TaskQuestions,
      LookBackAtTasks,
      RUN_FACTS,
      ReleaseSuspendedHolds,
      MainChatStandIns,
      LineAgents,
      FOLLOWED_TASKS_READER,
    ],
    useFactory: (
      types: PayloadTypes,
      mappers: IntegrationEventMappers,
      changeNotices: ChangeNotices,
      subscribers: EventSubscribers,
      projections: EventProjections,
      ids: IdGeneratorPort,
      clock: ClockPort,
      acceptances: CreateTaskFromProposal,
      setup: ReconcileSetup,
      tasks: TaskRepository,
      notifier: OutsideTaskNotices,
      lines: LineMapsPort,
      chats: ChatRepository,
      taskDispatch: DispatchTask,
      chatDispatch: DispatchChat,
      transaction: TransactionPort,
      toolUsedHooks: ToolUsedHooks,
      notices: Notices,
      channelNotices: ChannelNoticesPort,
      inboxRequests: InboxRequestRepository,
      draftStates: TaskDraftStatesPort,
      welcomes: TeamWelcomesPort,
      runsFacade: RunsPort,
      dispatches: DispatchRepository,
      routing: RunRouting,
      journals: RunJournalReaderPort,
      turns: TakeTurn,
      readings: RunJournalReadingsPort,
      placements: TaskPlacementsPort,
      noticeRepository: NoticeRepository,
      raisedNotices: TeamNoticesPort,
      resuming: ResumeTaskRun,
      retirement: SandboxRetirementPort,
      pullRequests: PullRequestPort,
      setupStatus: SetupStatus,
      askedInInbox: InboxRequestsPort,
      proposalSets: TaskProposalSetRepository,
      hostOutages: HostOutagesPort,
      variantLines: VariantLines,
      effects: EffectsPort,
      goneArchiveHolders: GoneArchiveHoldersPort,
      teams: TeamDirectoryPort,
      agentChats: AgentChats,
      artifacts: LetGoArtifacts,
      goals: FollowGoals,
      artifactFiles: DiscardArtifactFiles,
      agents: AgentsPort,
      renewals: SessionRenewals,
      agentWakeUps: AgentWakeUps,
      replies: ChatRepliesPort,
      agentInbox: AgentInbox,
      taskQuestions: TaskQuestions,
      lookBack: LookBackAtTasks,
      facts: RunFactsPort,
      suspendedHolds: ReleaseSuspendedHolds,
      standIns: MainChatStandIns,
      lineAgents: LineAgents,
      followedTasks: FollowedTasksReaderPort,
    ) => {
      types.register('work', WORK_PAYLOAD_TYPES);
      mappers.register(WORK_EVENT_MAPPERS);
      changeNotices.register(WORK_CHANGE_NOTICES);
      const taskSandbox = new RetireTaskSandbox(tasks, retirement);
      projections.register(
        workProjections(
          taskSandbox,
          new LetGoArchivesOfDeletedWork(goneArchiveHolders),
        ),
      );
      subscribers.register([
        ...workSubscribers({
          handOver: new HandOver(
            tasks,
            lines,
            routing,
            journals,
            readings,
            new ClaimEvidence(journals, readings),
            facts,
          ),
          answeredRuns: new TakeUpAnsweredRun(
            tasks,
            dispatches,
            lines,
            resuming,
            effects,
            clock,
          ),
          turns,
          chatOutcomes: new ChatOutcomes(
            chats,
            chatDispatch,
            journals,
            renewals,
            agentWakeUps,
          ),
          channel: new NotifyChannel(
            chats,
            lines,
            channelNotices,
            journals,
            readings,
            agents,
          ),
          welcoming: new WelcomeTeam(
            teams,
            lines,
            tasks,
            welcomes,
            setupStatus,
            ids,
            clock,
          ),
          acceptances,
          outsideTools: new NotifyOutsideTools(
            tasks,
            inboxRequests,
            notifier,
            transaction,
            clock,
          ),
          outsideNotices: new NotifyOutsideToolsOfNotices(
            noticeRepository,
            raisedNotices,
          ),
          taskRuns: new OrderTaskRun(
            tasks,
            lines,
            dispatches,
            taskDispatch,
            clock,
            variantLines,
          ),
          detachedRuns: new CancelDetachedRun(runsFacade),
          chatRuns: new OrderChatRun(chats, dispatches, chatDispatch, clock),
          orderedRuns: new EnqueueOrderedRun(
            dispatches,
            tasks,
            chats,
            runsFacade,
            agentWakeUps,
          ),
          unorderedRuns: new DropUnorderedRun(
            tasks,
            chats,
            chatDispatch,
            agentWakeUps,
            clock,
          ),
          dispatchEndings: new DispatchRunEndings(dispatches, clock),
          setup,
          agentChats,
          renewals,
          agentWakeUps,
          agentInbox,
          taskQuestions,
          lookBack,
          agentWords: new KeepAgentWords(
            chats,
            journals,
            readings,
            replies,
            agentInbox,
          ),
          deletingChats: new DeleteTeamChats(chats),
          leftTasks: new PassOnTasksOfDeletedAgent(
            followedTasks,
            tasks,
            lines,
            lineAgents,
            transaction,
            clock,
          ),
          artifacts,
          goals,
          artifactFiles,
          taskInboxRequests: new DeleteTaskInboxRequests(inboxRequests),
          taskProposals: new TaskProposalInbox(
            askedInInbox,
            proposalSets,
            transaction,
          ),
          deletedTaskProposals: new DeleteTaskProposals(proposalSets),
          taskDraft: new DeleteTaskDraft(draftStates),
          taskSandbox,
          chatSandbox: new RetireChatSandbox(chats, retirement),
          toolUsedHooks,
          notices,
          takenMarks: new ReleaseTakenMarks(tasks, transaction),
          taskPullRequests: new TrackTaskPullRequests(
            tasks,
            lines,
            placements,
            taskDispatch,
            transaction,
            clock,
          ),
          chatsOfTasks: new TellChatOfTask(chats, chatDispatch, transaction),
          chatsOfTaskEndings: new TellChatOfTaskEnding(
            chats,
            transaction,
            standIns,
          ),
          hostOutages: new TellAdminsOfHostOutages(hostOutages, notices),
          stackedTasks: new RetargetStackedTasks(
            tasks,
            pullRequests,
            transaction,
          ),
          suspendedHolds,
          blockedTasks: new ReleaseBlockedTasks(
            tasks,
            lines,
            placements,
            taskDispatch,
            transaction,
            clock,
          ),
        }),
      ]);
      return true;
    },
  },

  ...bindQueryHandler(ListTasksQuery, ListTasksHandler, [
    TASK_READER,
    WorkAccess,
    LINE_MAPS,
  ]),

  ...bindQueryHandler(ReadBoardChangesQuery, ReadBoardChangesHandler, [
    TASK_READER,
    BOARD_CHANGES,
    WorkAccess,
    LINE_MAPS,
    CONTENT_HASH,
  ]),

  ...bindQueryHandler(ReadTaskQuery, ReadTaskHandler, [
    TASK_READER,
    WorkAccess,
    LINE_MAPS,
  ]),

  ...bindQueryHandler(
    ListBoardPullRequestsQuery,
    ListBoardPullRequestsHandler,
    [TASK_READER, TASK_PULL_REQUEST_SUMMARIES, WorkAccess],
  ),

  ...bindQueryHandler(ListTaskPullRequestsQuery, ListTaskPullRequestsHandler, [
    TASK_READER,
    TASK_PULL_REQUEST_SUMMARIES,
    WorkAccess,
  ]),

  ...bindQueryHandler(ListTaskServersQuery, ListTaskServersHandler, [
    TASK_READER,
    SANDBOX_SERVERS,
    WorkAccess,
  ]),

  ...bindQueryHandler(ListTaskRunsQuery, ListTaskRunsHandler, [
    RUN_READER,
    RunAccess,
    LINE_MAPS,
  ]),

  ...bindQueryHandler(ListTeamRunsQuery, ListTeamRunsHandler, [
    RUN_READER,
    RunAccess,
    LINE_MAPS,
  ]),

  ...bindQueryHandler(ReadRunChangesQuery, ReadRunChangesHandler, [
    RUN_READER,
    WORK_CHANGES,
    RunAccess,
    LINE_MAPS,
    CONTENT_HASH,
  ]),

  ...bindQueryHandler(ReadTeamRunQuery, ReadTeamRunHandler, [
    RUN_READER,
    RunAccess,
    LINE_MAPS,
  ]),

  ...bindQueryHandler(ReadRunConfigQuery, ReadRunConfigHandler, [
    RUN_READER,
    RunAccess,
  ]),

  ...bindQueryHandler(ReadRunNotesQuery, ReadRunNotesHandler, [
    RUN_READER,
    RUN_USAGES,
    RunAccess,
    LINE_MAPS,
  ]),

  ...bindQueryHandler(ReadTaskNotesQuery, ReadTaskNotesHandler, [
    RUN_READER,
    RunAccess,
  ]),

  ...bindQueryHandler(ListTaskProposalsQuery, ListTaskProposalsHandler, [
    TASK_LOOKUP_READER,
    LINE_MAPS,
    WorkAccess,
    TASK_PROPOSAL_READER,
  ]),

  ...bindQueryHandler(ListTaskMovesQuery, ListTaskMovesHandler, [
    RUN_READER,
    RunAccess,
  ]),

  ...bindQueryHandler(ReadAttachmentQuery, ReadAttachmentHandler, [
    WorkAccess,
    ATTACHMENT_READER,
    ATTACHMENT_STORE,
  ]),

  ...bindQueryHandler(ReadRunAttachmentQuery, ReadRunAttachmentHandler, [
    RunWorks,
    ATTACHMENT_STORE,
  ]),

  ...bindQueryHandler(PendingMessagesQuery, PendingMessagesHandler, [RunWorks]),

  ...bindQueryHandler(ListChatsQuery, ListChatsHandler, [
    WorkAccess,
    CHAT_READER,
    AGENTS,
  ]),

  ...bindQueryHandler(ListGoalsQuery, ListGoalsHandler, [GoalViews]),
  ...bindQueryHandler(ReadGoalQuery, ReadGoalHandler, [GoalViews]),
  ...bindCommandHandler(DecideGoalCommand, DecideGoalHandler, [
    GOAL_REPOSITORY,
    WorkAccess,
    TRANSACTION,
    CLOCK,
  ]),

  ...bindQueryHandler(ListArtifactsQuery, ListArtifactsHandler, [
    ARTIFACT_READER,
    ArtifactViewing,
  ]),

  ...bindQueryHandler(ReadArtifactQuery, ReadArtifactHandler, [
    ArtifactViewing,
  ]),

  ...bindQueryHandler(LinkArtifactContentQuery, LinkArtifactContentHandler, [
    ArtifactViewing,
    ARTIFACT_LINKS,
  ]),

  ...bindQueryHandler(OpenArtifactContentQuery, OpenArtifactContentHandler, [
    ARTIFACT_LINKS,
    ArtifactViewing,
    ATTACHMENT_STORE,
  ]),

  ...bindCommandHandler(PublishArtifactCommand, PublishArtifactHandler, [
    RunWorks,
    CHAT_REPOSITORY,
    MAIN_CHATS,
    ARTIFACT_REPOSITORY,
    FilesLoader,
    ID_GENERATOR,
    CLOCK,
    TRANSACTION,
    RunTraces,
  ]),

  ...bindCommandHandler(ShareArtifactCommand, ShareArtifactHandler, [
    ArtifactLoader,
    ARTIFACT_REPOSITORY,
    TRANSACTION,
  ]),

  ...bindCommandHandler(DeleteArtifactCommand, DeleteArtifactHandler, [
    ArtifactLoader,
    ARTIFACT_REPOSITORY,
    TRANSACTION,
  ]),

  { provide: AGENT_PRESENCE_READER, useClass: DrizzleAgentPresenceReader },

  ...bindQueryHandler(ListAgentPresenceQuery, ListAgentPresenceHandler, [
    WORKSPACE_ACCESS,
    AGENTS,
    AGENT_PRESENCE_READER,
    CLOCK,
  ]),

  ...bindQueryHandler(ListThreadsQuery, ListThreadsHandler, [
    WorkAccess,
    CHAT_READER,
  ]),

  ...bindQueryHandler(ReadMainChatQuery, ReadMainChatHandler, [
    CHAT_READER,
    WorkAccess,
  ]),

  ...bindQueryHandler(ReadChatChangesQuery, ReadChatChangesHandler, [
    CHAT_READER,
    WORK_CHANGES,
    WorkAccess,
  ]),

  ...bindQueryHandler(ReadChatQuery, ReadChatHandler, [
    CHAT_READER,
    WorkAccess,
  ]),

  ...bindQueryHandler(ReadChatJournalQuery, ReadChatJournalHandler, [
    RUN_JOURNAL_READER,
    RunAccess,
  ]),

  ...bindQueryHandler(ListChatJournalRunsQuery, ListChatJournalRunsHandler, [
    RUN_JOURNAL_READER,
    RunAccess,
  ]),

  {
    provide: RunAccess,
    inject: [RUN_VIEWERS, CHAT_READER, WorkAccess],
    useFactory: (
      viewers: RunViewersPort,
      chats: ChatReaderPort,
      access: WorkAccess,
    ) => {
      const runAccess = new RunAccess(chats, access);

      viewers.register(runAccess);

      return runAccess;
    },
  },

  {
    provide: WorkAccess,
    inject: [
      WORKSPACE_ACCESS,
      WORKSPACE_READER,
      TEAM_DIRECTORY,
      TEAM_JOIN_DATES,
    ],
    useFactory: (
      access: WorkspaceAccessPort,
      workspaces: WorkspaceReaderPort,
      teams: TeamDirectoryPort,
      joined: TeamJoinDatesPort,
    ) => new WorkAccess(access, workspaces, teams, joined),
  },

  ...bindQueryHandler(ListInboxQuery, ListInboxHandler, [
    INBOX_READER,
    WorkAccess,
  ]),

  ...bindQueryHandler(ReadInboxChangesQuery, ReadInboxChangesHandler, [
    INBOX_READER,
    WORK_CHANGES,
    WorkAccess,
    CONTENT_HASH,
  ]),

  ...bindQueryHandler(ReadInboxItemQuery, ReadInboxItemHandler, [
    INBOX_READER,
    WorkAccess,
  ]),

  ...bindQueryHandler(ReadInboxNoticeQuery, ReadInboxNoticeHandler, [
    INBOX_READER,
    WorkAccess,
  ]),

  ...bindQueryHandler(ReadTaskTraceQuery, ReadTaskTraceHandler, [
    RUN_READER,
    RUN_JOURNAL_READER,
    RUN_CONNECTIONS,
    RUN_JOURNAL_READINGS,
    RunAccess,
  ]),

  ...bindQueryHandler(ReadRunnerHistoryQuery, ReadRunnerHistoryHandler, [
    HistoryAccesses,
    STATION_RUN_READER,
    RUN_RESULTS,
    RUN_USAGES,
    StationRunHistories,
  ]),

  ...bindQueryHandler(ReadRunnerTraceQuery, ReadRunnerTraceHandler, [
    HistoryAccesses,
    RUNNER_TRACE_READER,
    RUN_CONNECTIONS,
    RUN_JOURNAL_READINGS,
  ]),

  ...bindQueryHandler(ReadTaskJournalQuery, ReadTaskJournalHandler, [
    RUN_JOURNAL_READER,
    RunAccess,
  ]),

  ...bindQueryHandler(ListTaskJournalRunsQuery, ListTaskJournalRunsHandler, [
    RUN_JOURNAL_READER,
    RunAccess,
  ]),

  ...bindCommandHandler(AddTaskCommand, AddTaskHandler, [
    TASK_REPOSITORY,
    TASK_PLACEMENTS,
    LineLoader,
    ID_GENERATOR,
    CLOCK,
    CreateTask,
    FilesLoader,
    REPOSITORY_SETTINGS,
    SeenBlockers,
    TRANSACTION,
  ]),

  ...bindCommandHandler(
    GrantAttachmentUploadCommand,
    GrantAttachmentUploadHandler,
    [WorkAccess, ATTACHMENT_STORE, ID_GENERATOR],
  ),

  ...bindCommandHandler(
    GrantRunAttachmentUploadCommand,
    GrantRunAttachmentUploadHandler,
    [RUN_LEASES, ATTACHMENT_STORE, ID_GENERATOR],
  ),

  {
    provide: DeleteChatsWithoutAgent,
    inject: [CHATS_WITHOUT_AGENT, CHAT_REPOSITORY, TRANSACTION, LOGGER],
    useFactory: (
      found: ChatsWithoutAgentPort,
      chats: ChatRepository,
      transaction: TransactionPort,
      logger: LoggerPort,
    ) => new DeleteChatsWithoutAgent(found, chats, transaction, logger),
  },

  ...bindCommandHandler(
    DeleteChatsWithoutAgentCommand,
    DeleteChatsWithoutAgentHandler,
    [DeleteChatsWithoutAgent],
  ),

  ...bindCommandHandler(DeleteTaskCommand, DeleteTaskHandler, [
    TASK_REPOSITORY,
    LineLoader,
    TRANSACTION,
    CLOCK,
  ]),

  ...bindCommandHandler(AnswerConversationCommand, AnswerConversationHandler, [
    ConversationLoader,
    TASK_REPOSITORY,
    DispatchTask,
    TRANSACTION,
    CLOCK,
    FilesLoader,
    DraftSending,
    PROCESSED_EVENTS,
    AgentTags,
  ]),

  ...bindQueryHandler(JoinTaskDraftQuery, JoinTaskDraftHandler, [
    TASK_WORKSPACES,
    WorkAccess,
  ]),

  {
    provide: WorkingCopyTargets,
    inject: [TASK_WORKSPACES, CHAT_REPOSITORY, WorkAccess],
    useFactory: (
      tasks: TaskWorkspacesPort,
      chats: ChatRepository,
      access: WorkAccess,
    ) => new WorkingCopyTargets(tasks, chats, access),
  },

  { provide: WORKING_COPY_ACCESS, useExisting: WorkingCopyTargets },

  ...bindCommandHandler(ForwardServerCommand, ForwardServerHandler, [
    WorkingCopyTargets,
    SANDBOX_FORWARDS,
  ]),

  ...bindCommandHandler(StartServerCommand, StartServerHandler, [
    WorkingCopyTargets,
    SANDBOX_SERVERS,
  ]),

  ...bindCommandHandler(ConnectEditorCommand, ConnectEditorHandler, [
    WorkingCopyTargets,
    EDITOR_LEASES,
  ]),

  ...bindQueryHandler(ReadEditorConnectionQuery, ReadEditorConnectionHandler, [
    WorkingCopyTargets,
    EDITOR_LEASES,
  ]),

  ...bindQueryHandler(ReadTaskDraftQuery, ReadTaskDraftHandler, [
    TASK_DRAFT_STATES,
  ]),

  ...bindCommandHandler(KeepTaskDraftCommand, KeepTaskDraftHandler, [
    TASK_DRAFT_STATES,
  ]),

  ...bindQueryHandler(OnboardingQuery, OnboardingHandler, [
    WorkAccess,
    SetupStatus,
    TEAM_WELCOMES,
  ]),

  ...bindCommandHandler(
    MarkInboxRequestReadCommand,
    MarkInboxRequestReadHandler,
    [InboxRequestLoader, INBOX_REQUEST_REPOSITORY, CLOCK],
  ),
  ...bindCommandHandler(ResolveNoticeCommand, ResolveNoticeHandler, [
    NoticeLoader,
    NOTICE_REPOSITORY,
    CLOCK,
  ]),
  ...bindCommandHandler(
    MarkConversationReadCommand,
    MarkConversationReadHandler,
    [ConversationLoader, TASK_REPOSITORY, CLOCK],
  ),
  ...bindCommandHandler(
    ResolveConversationCommand,
    ResolveConversationHandler,
    [ConversationLoader, TASK_REPOSITORY, CLOCK],
  ),
  ...bindCommandHandler(
    ResolveInboxRequestCommand,
    ResolveInboxRequestHandler,
    [InboxRequestLoader, INBOX_REQUEST_REPOSITORY, CLOCK],
  ),
  ...bindCommandHandler(ReopenConversationCommand, ReopenConversationHandler, [
    ConversationLoader,
    TASK_REPOSITORY,
    CLOCK,
  ]),
  ...bindCommandHandler(ReopenInboxRequestCommand, ReopenInboxRequestHandler, [
    InboxRequestLoader,
    INBOX_REQUEST_REPOSITORY,
    CLOCK,
  ]),
  ...bindCommandHandler(ReopenNoticeCommand, ReopenNoticeHandler, [
    NoticeLoader,
    NOTICE_REPOSITORY,
    CLOCK,
  ]),

  {
    provide: PullRequestOpeningHook,
    inject: [
      TASK_VIEWS,
      LIFECYCLE_HOOKS,
      PULL_REQUESTS,
      PULL_REQUESTS_BEING_OPENED,
      ID_GENERATOR,
      CLOCK,
      LOGGER,
    ],
    useFactory: (
      taskViews: TaskViewsPort,
      hooks: LifecycleHooksPort,
      pullRequests: PullRequestPort,
      openings: PullRequestsBeingOpenedPort,
      ids: IdGeneratorPort,
      clock: ClockPort,
      logger: LoggerPort,
    ) =>
      new PullRequestOpeningHook(
        taskViews,
        hooks,
        pullRequests,
        openings,
        ids,
        clock,
        logger,
      ),
  },

  {
    provide: OpenPullRequest,
    inject: [
      TASK_REPOSITORY,
      LINE_MAPS,
      PULL_REQUESTS,
      TRANSACTION,
      PullRequestOpeningHook,
      CLOCK,
      PULL_REQUEST_OPENING_HOLDS,
      LOGGER,
    ],
    useFactory: (
      tasks: TaskRepository,
      lines: LineMapsPort,
      pullRequests: PullRequestPort,
      transaction: TransactionPort,
      openingHook: PullRequestOpeningHook,
      clock: ClockPort,
      holds: PullRequestOpeningHoldsPort,
      logger: LoggerPort,
    ) =>
      new OpenPullRequest(
        tasks,
        lines,
        pullRequests,
        transaction,
        openingHook,
        clock,
        holds,
        logger,
      ),
  },

  {
    provide: BUILT_IN_TOOL_USES,
    inject: [
      OpenPullRequest,
      CHAT_REPOSITORY,
      LINE_MAPS,
      CLOCK,
      PULL_REQUEST_REVIEWING,
      PULL_REQUESTS,
      TRANSACTION,
      TASK_LOOKUP_READER,
      CHECK_RUNS,
      AttachmentCopies,
      OPEN_TASK_READER,
      TASK_PLACEMENTS,
      WorkAccess,
      CreateTask,
      ID_GENERATOR,
      TASK_REPOSITORY,
      PullRequestOpeningHook,
      REPOSITORY_SETTINGS,
      TASK_PROPOSAL_SETS,
      MainChatStandIns,
      FollowedTasks,
    ],
    useFactory: (
      opening: OpenPullRequest,
      chats: ChatRepository,
      lines: LineMapsPort,
      clock: ClockPort,
      reviewing: PullRequestReviewingPort,
      pullRequests: PullRequestPort,
      transaction: TransactionPort,
      tasks: TaskLookupReaderPort,
      checkRuns: CheckRunsPort,
      copies: AttachmentCopies,
      openTasks: OpenTaskReaderPort,
      placements: TaskPlacementsPort,
      access: WorkAccess,
      createTask: CreateTask,
      ids: IdGeneratorPort,
      taskRepository: TaskRepository,
      openingHook: PullRequestOpeningHook,
      settings: RepositorySettingsPort,
      proposalSets: TaskProposalSetRepository,
      standIns: MainChatStandIns,
      followedTasks: FollowedTasks,
    ): readonly BuiltInToolUse[] => {
      const proposer = new TaskRunProposer(
        proposalSets,
        lines,
        taskRepository,
        copies,
        ids,
        clock,
      );

      return [
        new PullRequestToolUse(opening, proposer),
        new ChecksToolUse(tasks, checkRuns),
        new OpenTasksToolUse(lines, openTasks, clock, chats, followedTasks),
        new ProposeTaskToolUse(
          new ChatTaskProposer(
            chats,
            lines,
            taskRepository,
            copies,
            clock,
            transaction,
          ),
          proposer,
        ),
        new ChatPullRequestToolUse(
          chats,
          taskRepository,
          lines,
          placements,
          access,
          createTask,
          pullRequests,
          openingHook,
          transaction,
          settings,
          ids,
          clock,
          standIns,
        ),
        new ReviewCommentToolUse(reviewing),
        new ReviewToolUse(reviewing),
      ];
    },
  },

  {
    provide: BuiltInTools,
    inject: [BUILT_IN_TOOL_USES, ChatToolExtensions],
    useFactory: (
      uses: readonly BuiltInToolUse[],
      extensions: ChatToolExtensions,
    ) => new BuiltInTools(uses, extensions),
  },

  {
    provide: IntegrationTools,
    inject: [
      TASK_REPOSITORY,
      LINE_MAPS,
      IntegrationTaskViews,
      INTEGRATION_TOOL_CALLS,
      RunWorks,
      CHAT_REPOSITORY,
      NamedAgents,
    ],
    useFactory: (
      tasks: TaskRepository,
      lines: LineMapsPort,
      taskViews: IntegrationTaskViews,
      calls: IntegrationToolCallsPort,
      works: RunWorks,
      chats: ChatRepository,
      agents: NamedAgents,
    ) =>
      new IntegrationTools(
        tasks,
        lines,
        taskViews,
        calls,
        works,
        chats,
        agents,
      ),
  },

  ...bindCommandHandler(CarryGitCallCommand, CarryGitCallHandler, [
    CarryGitCall,
  ]),
  ...bindQueryHandler(WantedPushFilesQuery, WantedPushFilesHandler, [
    PushFiles,
  ]),
  ...bindCommandHandler(TellPushFilesCommand, TellPushFilesHandler, [
    PushFiles,
  ]),

  ...bindCommandHandler(CarryBaseGitCallCommand, CarryBaseGitCallHandler, [
    CarryBaseGitCall,
  ]),

  ...bindCommandHandler(UseToolCommand, UseToolHandler, [
    RunWorks,
    ToolSources,
    TASK_VIEWS,
    LIFECYCLE_HOOKS,
    ID_GENERATOR,
    TOOL_USES,
    CLOCK,
    EFFECTS,
  ]),

  { provide: TOOL_USES, useClass: DrizzleToolUses },

  { provide: RUN_TOOL_USE_READER, useClass: DrizzleRunToolUseReader },

  {
    provide: RUN_TOOL_USES,
    inject: [RUN_TOOL_USE_READER, CLOCK],
    useFactory: (reader: RunToolUseReaderPort, clock: ClockPort) =>
      new RunToolUses(reader, clock),
  },

  {
    provide: PurgeToolUses,
    inject: [TOOL_USES, CLOCK],
    useFactory: (uses: ToolUsesPort, clock: ClockPort) =>
      new PurgeToolUses(uses, clock),
  },

  {
    provide: ToolUsesWorker,
    inject: [PurgeToolUses, LOGGER],
    useFactory: (purging: PurgeToolUses, logger: LoggerPort) =>
      new ToolUsesWorker(purging, logger),
  },

  {
    provide: ToolUsedHooks,
    inject: [TASK_VIEWS, LIFECYCLE_HOOKS],
    useFactory: (taskViews: TaskViewsPort, hooks: LifecycleHooksPort) =>
      new ToolUsedHooks(taskViews, hooks),
  },

  ...bindCommandHandler(AskPermissionCommand, AskPermissionHandler, [
    RunWorks,
    HARNESS_TOOL_NAMES,
  ]),

  ...bindCommandHandler(StartChatCommand, StartChatHandler, [
    WorkAccess,
    CHAT_REPOSITORY,
    FilesLoader,
    TracesLoader,
    LINE_MAPS,
    DispatchChat,
    HARNESS_LAUNCH,
    AGENTS,
    ID_GENERATOR,
    CLOCK,
    TRANSACTION,
  ]),

  ...bindCommandHandler(ReplyInThreadCommand, ReplyInThreadHandler, [
    WorkAccess,
    CHAT_REPOSITORY,
    FilesLoader,
    LINE_MAPS,
    DispatchChat,
    HARNESS_LAUNCH,
    AGENTS,
    NamedAgents,
    ID_GENERATOR,
    CLOCK,
    TRANSACTION,
    PROCESSED_EVENTS,
  ]),

  ...bindCommandHandler(SendChatMessageCommand, SendChatMessageHandler, [
    ChatLoader,
    CHAT_REPOSITORY,
    FilesLoader,
    TracesLoader,
    DispatchChat,
    CLOCK,
    TRANSACTION,
    PROCESSED_EVENTS,
  ]),

  ...bindCommandHandler(StopChatCommand, StopChatHandler, [ChatLoader, RUNS]),

  ...bindCommandHandler(AcceptProposalCommand, AcceptProposalHandler, [
    ChatLoader,
    CHAT_REPOSITORY,
    CLOCK,
    WorkAccess,
  ]),

  ...bindCommandHandler(AcceptTaskProposalCommand, AcceptTaskProposalHandler, [
    TaskProposalDecisions,
  ]),

  ...bindCommandHandler(
    DismissTaskProposalCommand,
    DismissTaskProposalHandler,
    [TaskProposalDecisions],
  ),

  ...bindCommandHandler(
    RestoreTaskProposalCommand,
    RestoreTaskProposalHandler,
    [TaskProposalDecisions],
  ),

  ...bindCommandHandler(DecideChatApprovalCommand, DecideChatApprovalHandler, [
    ChatLoader,
    CHAT_REPOSITORY,
    WorkAccess,
    PERSON_READER,
    DispatchChat,
    CLOCK,
    TRANSACTION,
  ]),

  ...bindCommandHandler(DismissProposalCommand, DismissProposalHandler, [
    ChatLoader,
    CHAT_REPOSITORY,
    CLOCK,
  ]),

  ...bindCommandHandler(RestoreProposalCommand, RestoreProposalHandler, [
    ChatLoader,
    CHAT_REPOSITORY,
    CLOCK,
  ]),

  ...bindCommandHandler(ResolveChatCommand, ResolveChatHandler, [
    ChatLoader,
    CHAT_REPOSITORY,
    CLOCK,
    LOGGER,
  ]),
  ...bindCommandHandler(ReopenChatCommand, ReopenChatHandler, [
    ChatLoader,
    CHAT_REPOSITORY,
    CLOCK,
    LOGGER,
  ]),
  ...bindCommandHandler(MarkChatReadCommand, MarkChatReadHandler, [
    ChatLoader,
    CHAT_REPOSITORY,
    CHAT_READINGS,
    CLOCK,
    LOGGER,
  ]),

  ...bindCommandHandler(
    ReplyToReviewCommentCommand,
    ReplyToReviewCommentHandler,
    [RunLoader, TASK_REPOSITORY, LINE_MAPS, REVIEW_COMMENTS, CLOCK, EFFECTS],
  ),

  ...bindCommandHandler(SendMessageCommand, SendMessageHandler, [
    DISPATCH_REPOSITORY,
    TRANSACTION,
    FilesLoader,
    DraftSending,
    MessageSending,
  ]),

  ...bindCommandHandler(SendTaskMessageCommand, SendTaskMessageHandler, [
    TASK_REPOSITORY,
    LineLoader,
    TRANSACTION,
    FilesLoader,
    DraftSending,
    MessageSending,
  ]),

  ...bindCommandHandler(StartTaskRunCommand, StartTaskRunHandler, [
    TASK_REPOSITORY,
    LineLoader,
    DispatchTask,
    TRANSACTION,
  ]),

  ...bindCommandHandler(StartTaskOverCommand, StartTaskOverHandler, [
    TASK_REPOSITORY,
    LineLoader,
    DispatchTask,
    TRANSACTION,
    CLOCK,
  ]),

  ...bindCommandHandler(StopRunCommand, StopRunHandler, [
    RUNS,
    DISPATCH_REPOSITORY,
    TASK_REPOSITORY,
    TakeTurn,
    WorkAccess,
  ]),

  ...bindCommandHandler(AckMessagesCommand, AckMessagesHandler, [
    RunWorks,
    CLOCK,
  ]),

  ...bindCommandHandler(MoveTaskCommand, MoveTaskHandler, [
    TASK_REPOSITORY,
    LineLoader,
    TRANSACTION,
    HandMoving,
  ]),

  ...bindCommandHandler(ResumeLineCommand, ResumeLineHandler, [
    TASK_REPOSITORY,
    LineLoader,
    LineResuming,
    TRANSACTION,
    PERSON_READER,
  ]),

  ...bindCommandHandler(AssignTaskCommand, AssignTaskHandler, [
    TASK_REPOSITORY,
    WorkAccess,
    TRANSACTION,
    LINE_MAPS,
  ]),

  ...bindCommandHandler(BlockTaskCommand, BlockTaskHandler, [
    TASK_REPOSITORY,
    WorkAccess,
    TRANSACTION,
    LINE_MAPS,
    SeenBlockers,
    TASK_BLOCKING,
    CLOCK,
  ]),
];

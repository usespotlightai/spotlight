import { AgentsModule } from '@agents/agents.module';
import { QUESTION_RUNS } from '@agents/application/ports/question-runs.port';
import { CatalogModule } from '@catalog/catalog.module';
import { GitHubModule } from '@github/github.module';
import { IdentityModule } from '@identity/identity.module';
import { KEPT_WORKING_COPY_STORES } from '@lines/application/ports/kept-working-copy-stores.port';
import { STATION_DELETION_GUARD } from '@lines/application/ports/station-deletion-guard.port';
import { LinesModule } from '@lines/lines.module';
import { Module } from '@nestjs/common';
import { contextBindings } from '@platform/bindings/context-bindings';
import { WORKING_COPY_ACCESS } from '@runners/application/ports/working-copy-access.port';
import { RunnersModule } from '@runners/runners.module';
import { RunsModule } from '@runs/runs.module';
import { SecretsModule } from '@secrets/secrets.module';
import { CHAT_RUNS } from '@work/application/ports/chat-runs.port';
import { CHAT_TOOL_EXTENSIONS } from '@work/application/ports/chat-tool-extensions.port';
import { CONNECTION_ASKS } from '@work/application/ports/connection-asks.port';
import { FILED_TASKS } from '@work/application/ports/filed-tasks.port';
import { HAPPENING_ORIGINS } from '@work/application/ports/happening-origins.port';
import { HAPPENING_REACTIONS } from '@work/application/ports/happening-reactions.port';
import { INBOX_REQUESTS } from '@work/application/ports/inbox-requests.port';
import { MEMBER_INBOXES } from '@work/application/ports/member-inboxes.port';
import { NOTE_FILES } from '@work/application/ports/note-files.port';
import { NOTICES } from '@work/application/ports/notices.port';
import { RUN_EVIDENCE } from '@work/application/ports/run-evidence.port';
import { RUN_TOOL_USES } from '@work/application/ports/run-tool-uses.port';
import { SENT_BACK_RUNS } from '@work/application/ports/sent-back-runs.port';
import { STATION_ASKS } from '@work/application/ports/station-asks.port';
import { STATION_CONFIG_CANDIDATES } from '@work/application/ports/station-config-candidates.port';
import { STATION_HISTORY } from '@work/application/ports/station-history.port';
import { STATION_PLACEMENTS } from '@work/application/ports/station-placements.port';
import { STATION_RUNS } from '@work/application/ports/station-runs.port';
import { STATION_TRIALS } from '@work/application/ports/station-trials.port';
import { TASK_HISTORY } from '@work/application/ports/task-history.port';
import { TASK_LESSONS } from '@work/application/ports/task-lessons.port';
import { TASK_LINKS } from '@work/application/ports/task-links.port';
import { TASK_MESSAGES } from '@work/application/ports/task-messages.port';
import { TASK_NOTES_FROM_HOOKS } from '@work/application/ports/task-notes-from-hooks.port';
import { TASK_RUN_OUTPUTS } from '@work/application/ports/task-run-outputs.port';
import { TASK_RUN_TRAILS } from '@work/application/ports/task-run-trails.port';
import { TASK_VIEWS } from '@work/application/ports/task-views.port';
import { TRACE_SCOPES } from '@work/application/ports/trace-scopes.port';
import { TRIAL_START_HOOKS } from '@work/application/ports/trial-start-hooks.port';
import { TRIALABLE_RUNS } from '@work/application/ports/trialable-runs.port';
import { VARIANT_RUNS } from '@work/application/ports/variant-runs.port';
import { WORK_RUN_LOOKUP } from '@work/application/ports/work-run-lookup.port';
import { WORK_TASK_LOOKUP } from '@work/application/ports/work-task-lookup.port';
import { WORK_STARTUP } from '@work/work.startup';
import { WORK_CONTROLLERS, WORK_PROVIDERS } from '@work/work.wiring';

const BINDINGS = contextBindings([
  QUESTION_RUNS,
  STATION_DELETION_GUARD,
  KEPT_WORKING_COPY_STORES,
  WORKING_COPY_ACCESS,
]);

@Module({
  imports: [
    IdentityModule,
    CatalogModule,
    GitHubModule,
    AgentsModule,
    RunnersModule,
    SecretsModule,
    LinesModule,
    RunsModule,
  ],
  controllers: [...WORK_CONTROLLERS],
  providers: [...WORK_PROVIDERS, WORK_STARTUP, ...BINDINGS.exposed],
  exports: [
    WORK_RUN_LOOKUP,
    TASK_LESSONS,
    WORK_TASK_LOOKUP,
    HAPPENING_ORIGINS,
    HAPPENING_REACTIONS,
    TASK_VIEWS,
    TASK_NOTES_FROM_HOOKS,
    INBOX_REQUESTS,
    MEMBER_INBOXES,
    NOTICES,
    STATION_RUNS,
    SENT_BACK_RUNS,
    VARIANT_RUNS,
    RUN_TOOL_USES,
    CHAT_RUNS,
    RUN_EVIDENCE,
    TRIALABLE_RUNS,
    STATION_CONFIG_CANDIDATES,
    STATION_TRIALS,
    STATION_PLACEMENTS,
    TRIAL_START_HOOKS,
    STATION_HISTORY,
    TRACE_SCOPES,
    CHAT_TOOL_EXTENSIONS,
    NOTE_FILES,
    CONNECTION_ASKS,
    TASK_LINKS,
    TASK_HISTORY,
    STATION_ASKS,
    FILED_TASKS,
    TASK_MESSAGES,
    TASK_RUN_TRAILS,
    TASK_RUN_OUTPUTS,
    ...BINDINGS.exposedTokens,
  ],
})
export class WorkModule {}

@Module({
  imports: [WorkModule],
  providers: [...BINDINGS.bound],
  exports: [...BINDINGS.tokens],
})
export class WorkBindingsModule {}

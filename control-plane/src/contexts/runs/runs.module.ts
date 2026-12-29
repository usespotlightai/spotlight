import { IdentityModule } from '@identity/identity.module';
import { SEEDING_HARNESS } from '@lines/application/ports/seeding-harness.port';
import { LinesModule } from '@lines/lines.module';
import { Module } from '@nestjs/common';
import { contextBindings } from '@platform/bindings/context-bindings';
import { QUEUED_WORK } from '@runners/application/ports/queued-work.port';
import { WORKING_COPY_IMAGES } from '@runners/application/ports/working-copy-images.port';
import { RunnersModule } from '@runners/runners.module';
import { ARCHIVE_HOLDERS } from '@runs/application/ports/archive-holders.port';
import { GONE_ARCHIVE_HOLDERS } from '@runs/application/ports/gone-archive-holders.port';
import { HARNESS_COMMANDS } from '@runs/application/ports/harness-commands.port';
import { HARNESS_LAUNCH } from '@runs/application/ports/harness-launch.port';
import { HARNESS_PROFILE_REVIEW } from '@runs/application/ports/harness-profile-review.port';
import { HARNESS_TOOL_NAMES } from '@runs/application/ports/harness-tool-names.port';
import { HELD_HARNESSES } from '@runs/application/ports/held-harnesses.port';
import { HOOK_TRACES } from '@runs/application/ports/hook-traces.port';
import { NETWORK_CALLS } from '@runs/application/ports/network-calls.port';
import { QUEUED_WAITS } from '@runs/application/ports/queued-waits.port';
import { RUN_ARCHIVES } from '@runs/application/ports/run-archives.port';
import { RUN_CONNECTIONS } from '@runs/application/ports/run-connections.port';
import { RUN_FACTS } from '@runs/application/ports/run-facts.port';
import { RUN_FILES } from '@runs/application/ports/run-files.port';
import { RUN_JOURNAL_READINGS } from '@runs/application/ports/run-journal-readings.port';
import { RUN_JOURNALS } from '@runs/application/ports/run-journals.port';
import { RUN_LEASES } from '@runs/application/ports/run-leases.port';
import { RUN_PROGRESS } from '@runs/application/ports/run-progress.port';
import {
  RUN_REQUESTER_LABELS,
  RUN_REQUESTER_PURPOSES,
} from '@runs/application/ports/run-requester-labels.port';
import { RUN_START_GATES } from '@runs/application/ports/run-start-gates.port';
import { RUN_TURNS } from '@runs/application/ports/run-turns.port';
import { RUN_USAGES } from '@runs/application/ports/run-usage-reader.port';
import { RUN_VIEWERS } from '@runs/application/ports/run-viewers.port';
import { RUNS } from '@runs/application/ports/runs.port';
import { STARTING_POINT_HOLDS } from '@runs/application/ports/starting-point-holds.port';
import { TEAM_RUNS } from '@runs/application/ports/team-runs.port';
import { TOOL_METERS } from '@runs/application/ports/tool-meters.port';
import { WORKING_COPY_HANDOFFS } from '@runs/application/ports/working-copy-handoffs.port';
import { RUNS_CONTROLLERS, RUNS_PROVIDERS } from '@runs/runs.wiring';
import { SecretsModule } from '@secrets/secrets.module';

const BINDINGS = contextBindings([
  SEEDING_HARNESS,
  WORKING_COPY_IMAGES,
  QUEUED_WORK,
]);

@Module({
  imports: [IdentityModule, SecretsModule, RunnersModule, LinesModule],
  controllers: [...RUNS_CONTROLLERS],
  providers: [...RUNS_PROVIDERS, ...BINDINGS.exposed],
  exports: [
    RUNS,
    RUN_FACTS,
    WORKING_COPY_HANDOFFS,
    RUN_ARCHIVES,
    RUN_LEASES,
    RUN_PROGRESS,
    QUEUED_WAITS,
    RUN_TURNS,
    RUN_USAGES,
    RUN_CONNECTIONS,
    RUN_JOURNALS,
    RUN_JOURNAL_READINGS,
    RUN_START_GATES,
    RUN_VIEWERS,
    RUN_FILES,
    ARCHIVE_HOLDERS,
    GONE_ARCHIVE_HOLDERS,
    RUN_REQUESTER_LABELS,
    RUN_REQUESTER_PURPOSES,
    HARNESS_LAUNCH,
    HARNESS_COMMANDS,
    HARNESS_TOOL_NAMES,
    HARNESS_PROFILE_REVIEW,
    HOOK_TRACES,
    TOOL_METERS,
    NETWORK_CALLS,
    STARTING_POINT_HOLDS,
    TEAM_RUNS,
    HELD_HARNESSES,
    ...BINDINGS.exposedTokens,
  ],
})
export class RunsModule {}

@Module({
  imports: [RunsModule],
  providers: [...BINDINGS.bound],
  exports: [...BINDINGS.tokens],
})
export class RunsBindingsModule {}

import {
  AGENT_RECORDS,
  type AgentRecordsPort,
} from '@agents/application/ports/agent-records.port';
import { CreateHarnessProfileCommand } from '@configuration/application/commands/create-harness-profile.command';
import { CreateSkillCommand } from '@configuration/application/commands/create-skill.command';
import { DeleteHarnessProfileCommand } from '@configuration/application/commands/delete-harness-profile.command';
import { DeleteSkillCommand } from '@configuration/application/commands/delete-skill.command';
import { CreateHarnessProfileHandler } from '@configuration/application/commands/handlers/create-harness-profile.handler';
import { CreateSkillHandler } from '@configuration/application/commands/handlers/create-skill.handler';
import { DeleteHarnessProfileHandler } from '@configuration/application/commands/handlers/delete-harness-profile.handler';
import { DeleteSkillHandler } from '@configuration/application/commands/handlers/delete-skill.handler';
import { LockTerraformStateHandler } from '@configuration/application/commands/handlers/lock-terraform-state.handler';
import {
  CreateTeamJudgeHandler,
  DeleteTeamJudgeHandler,
  UpdateTeamJudgeHandler,
} from '@configuration/application/commands/handlers/team-judge.handlers';
import { UnlockTerraformStateHandler } from '@configuration/application/commands/handlers/unlock-terraform-state.handler';
import { UpdateHarnessProfileHandler } from '@configuration/application/commands/handlers/update-harness-profile.handler';
import { UpdateSkillHandler } from '@configuration/application/commands/handlers/update-skill.handler';
import { WriteTerraformStateHandler } from '@configuration/application/commands/handlers/write-terraform-state.handler';
import { LockTerraformStateCommand } from '@configuration/application/commands/lock-terraform-state.command';
import {
  CreateTeamJudgeCommand,
  DeleteTeamJudgeCommand,
  UpdateTeamJudgeCommand,
} from '@configuration/application/commands/team-judge.commands';
import { UnlockTerraformStateCommand } from '@configuration/application/commands/unlock-terraform-state.command';
import { UpdateHarnessProfileCommand } from '@configuration/application/commands/update-harness-profile.command';
import { UpdateSkillCommand } from '@configuration/application/commands/update-skill.command';
import { WriteTerraformStateCommand } from '@configuration/application/commands/write-terraform-state.command';
import { CONFIGURATION_EVENT_MAPPERS } from '@configuration/application/integration-events/configuration.event-mappers';
import {
  EXPORTABLE_MEMORY_SETS,
  type ExportableMemorySetsPort,
} from '@configuration/application/ports/exportable-memory-sets.port';
import {
  HARNESS_PROFILE_COMPILER,
  type HarnessProfileCompilerPort,
} from '@configuration/application/ports/harness-profile-compiler.port';
import {
  HARNESS_PROFILE_RESOURCES,
  type HarnessProfileResourcesPort,
} from '@configuration/application/ports/harness-profile-resources.port';
import {
  HARNESS_REVIEW,
  type HarnessReviewPort,
} from '@configuration/application/ports/harness-review.port';
import {
  HOOK_CONFIGS,
  type HookConfigsPort,
} from '@configuration/application/ports/hook-configs.port';
import {
  INTEGRATION_CONFIGS,
  type IntegrationConfigsPort,
} from '@configuration/application/ports/integration-configs.port';
import { LOCAL_SKILLS } from '@configuration/application/ports/local-skills.port';
import {
  SECRET_NAMES,
  type SecretNamesPort,
} from '@configuration/application/ports/secret-names.port';
import { SECRET_USE_LOCKS } from '@configuration/application/ports/secret-use-locks.port';
import {
  SECRETS_AWAITING_VALUE,
  type SecretsAwaitingValuePort,
} from '@configuration/application/ports/secrets-awaiting-value.port';
import {
  SKILL_COMPILER,
  type SkillCompilerPort,
} from '@configuration/application/ports/skill-compiler.port';
import {
  TEAM_SKILL_FOLDERS,
  type TeamSkillFoldersPort,
} from '@configuration/application/ports/skill-folders.port';
import {
  SKILL_RESOURCES,
  type SkillResourcesPort,
} from '@configuration/application/ports/skill-resources.port';
import { STATION_SOURCE_EDITS } from '@configuration/application/ports/station-source-edits.port';
import { TEAM_CONFIGURATION } from '@configuration/application/ports/team-configuration.port';
import { TEAM_JUDGE_READINGS } from '@configuration/application/ports/team-judge-readings.port';
import { TEAM_SKILL_KEYS } from '@configuration/application/ports/team-skill-keys.port';
import {
  TERRAFORM_PROVIDER_PIN,
  type TerraformProviderPinPort,
} from '@configuration/application/ports/terraform-provider-pin.port';
import {
  TERRAFORM_STATE_BODIES,
  type TerraformStateBodiesPort,
} from '@configuration/application/ports/terraform-state-bodies.port';
import { TERRAFORM_STATE_READER } from '@configuration/application/ports/terraform-state-reader.port';
import { ImportHarnessProfileHandler } from '@configuration/application/queries/handlers/import-harness-profile.handler';
import { ImportSkillHandler } from '@configuration/application/queries/handlers/import-skill.handler';
import { ListHarnessProfileResourcesHandler } from '@configuration/application/queries/handlers/list-harness-profile-resources.handler';
import { ListSkillResourcesHandler } from '@configuration/application/queries/handlers/list-skill-resources.handler';
import { ReadHarnessProfileHandler } from '@configuration/application/queries/handlers/read-harness-profile.handler';
import { ReadSkillHandler } from '@configuration/application/queries/handlers/read-skill.handler';
import { ReadTerraformStateHandler } from '@configuration/application/queries/handlers/read-terraform-state.handler';
import { ResourceConfigurationHandler } from '@configuration/application/queries/handlers/resource-configuration.handler';
import {
  ImportTeamJudgeHandler,
  ListTeamJudgesHandler,
  ReadTeamJudgeHandler,
} from '@configuration/application/queries/handlers/team-judge.handlers';
import { TeamSkillsHandler } from '@configuration/application/queries/handlers/team-skills.handler';
import { WorkspaceConfigurationHandler } from '@configuration/application/queries/handlers/workspace-configuration.handler';
import { ImportHarnessProfileQuery } from '@configuration/application/queries/import-harness-profile.query';
import { ImportSkillQuery } from '@configuration/application/queries/import-skill.query';
import { ListHarnessProfileResourcesQuery } from '@configuration/application/queries/list-harness-profile-resources.query';
import { ListSkillResourcesQuery } from '@configuration/application/queries/list-skill-resources.query';
import { ReadHarnessProfileQuery } from '@configuration/application/queries/read-harness-profile.query';
import { ReadSkillQuery } from '@configuration/application/queries/read-skill.query';
import { ReadTerraformStateQuery } from '@configuration/application/queries/read-terraform-state.query';
import { ResourceConfigurationQuery } from '@configuration/application/queries/resource-configuration.query';
import {
  ImportTeamJudgeQuery,
  ListTeamJudgesQuery,
  ReadTeamJudgeQuery,
} from '@configuration/application/queries/team-judge.queries';
import { TeamSkillsQuery } from '@configuration/application/queries/team-skills.query';
import { WorkspaceConfigurationQuery } from '@configuration/application/queries/workspace-configuration.query';
import { DeleteTeamProfiles } from '@configuration/application/services/delete-team-profiles.service';
import { DeleteTeamSkills } from '@configuration/application/services/delete-team-skills.service';
import { DeleteWorkspaceStates } from '@configuration/application/services/delete-workspace-states.service';
import { ExportableConfigurations } from '@configuration/application/services/exportable-configurations.service';
import { HarnessProfileViews } from '@configuration/application/services/harness-profile-views.service';
import { ProfileSecretUses } from '@configuration/application/services/profile-secret-uses.service';
import { PruneStateBodies } from '@configuration/application/services/prune-state-bodies.service';
import { ReadySkills } from '@configuration/application/services/ready-skills.service';
import { SkillViews } from '@configuration/application/services/skill-views.service';
import { StationReferences } from '@configuration/application/services/station-references.service';
import { TeamConfiguration } from '@configuration/application/services/team-configuration.service';
import { TeamJudgeReadings } from '@configuration/application/services/team-judge-readings.service';
import { TeamSkillKeys } from '@configuration/application/services/team-skill-keys.service';
import { TeamSkillReading } from '@configuration/application/services/team-skill-reading.service';
import { TerraformStates } from '@configuration/application/services/terraform-states.service';
import {
  HARNESS_PROFILES,
  type HarnessProfileRepository,
} from '@configuration/domain/repositories/harness-profile.repository';
import type { SkillDefinitionRepository } from '@configuration/domain/repositories/skill-definition.repository';
import { SKILL_DEFINITIONS } from '@configuration/domain/repositories/skill-definition.repository';
import {
  TEAM_JUDGES,
  type TeamJudgeRepository,
} from '@configuration/domain/repositories/team-judge.repository';
import {
  TERRAFORM_STATES,
  type TerraformStateRepository,
} from '@configuration/domain/repositories/terraform-state.repository';
import type { JudgeHarnessCheck } from '@configuration/domain/services/judge-harness-check';
import { BuiltInSkills } from '@configuration/infrastructure/acl/built-in-skills.adapter';
import { HarnessReviewOfRuns } from '@configuration/infrastructure/acl/harness-review.adapter';
import {
  JUDGE_HARNESS_CHECK,
  JudgeHarnesses,
} from '@configuration/infrastructure/acl/judge-harness-check.adapter';
import { StationProfiles } from '@configuration/infrastructure/acl/station-profiles.adapter';
import { StationSkillTools } from '@configuration/infrastructure/acl/station-skill-tools.adapter';
import { TeamSkills } from '@configuration/infrastructure/acl/team-skills.adapter';
import { WorkspaceSecretUseLocks } from '@configuration/infrastructure/acl/workspace-secret-use-locks.adapter';
import { WorkspaceSecretsAwaitingValue } from '@configuration/infrastructure/acl/workspace-secrets-awaiting-value.adapter';
import { WorkspaceSecrets } from '@configuration/infrastructure/acl/workspace-secrets.adapter';
import { CONFIGURATION_PAYLOAD_TYPES } from '@configuration/infrastructure/events/configuration-payload-types';
import { DrizzleHarnessProfileDependents } from '@configuration/infrastructure/persistence/drizzle/readers/harness-profile-dependents.reader';
import { DrizzleHarnessProfileResources } from '@configuration/infrastructure/persistence/drizzle/readers/harness-profile-resources.reader';
import { DrizzleSkillDependents } from '@configuration/infrastructure/persistence/drizzle/readers/skill-dependents.reader';
import { DrizzleSkillResources } from '@configuration/infrastructure/persistence/drizzle/readers/skill-resources.reader';
import { DrizzleTeamJudgeDependents } from '@configuration/infrastructure/persistence/drizzle/readers/team-judge-dependents.reader';
import { DrizzleTeamSkillFolders } from '@configuration/infrastructure/persistence/drizzle/readers/team-skill-folders.reader';
import { DrizzleTerraformStateReader } from '@configuration/infrastructure/persistence/drizzle/readers/terraform-state.reader';
import { DrizzleHarnessProfiles } from '@configuration/infrastructure/persistence/drizzle/repositories/harness-profiles.repository';
import { DrizzleSkillDefinitions } from '@configuration/infrastructure/persistence/drizzle/repositories/skill-definitions.repository';
import { DrizzleTeamJudges } from '@configuration/infrastructure/persistence/drizzle/repositories/team-judges.repository';
import { DrizzleTerraformStates } from '@configuration/infrastructure/persistence/drizzle/repositories/terraform-states.repository';
import { HarnessProfileCompiler } from '@configuration/infrastructure/profiles/harness-profile.compile';
import { BuiltInSkillFiles } from '@configuration/infrastructure/skills/built-in-skill-files';
import { LocalSkillFiles } from '@configuration/infrastructure/skills/local-skill-files';
import { SkillCompiler } from '@configuration/infrastructure/skills/skill.compile';
import { S3TerraformStateBodies } from '@configuration/infrastructure/storage/s3-terraform-state-bodies';
import { HclStationSourceEdits } from '@configuration/infrastructure/terraform/hcl-station-source-edits';
import { PinnedTerraformProvider } from '@configuration/infrastructure/terraform/pinned-terraform-provider';
import { configurationSubscribers } from '@configuration/presentation/events/configuration.subscribers';
import { HarnessProfileResourceController } from '@configuration/presentation/http/controllers/harness-profile-resource.controller';
import { LocalSkillController } from '@configuration/presentation/http/controllers/local-skill.controller';
import { SkillResourceController } from '@configuration/presentation/http/controllers/skill-resource.controller';
import { SkillController } from '@configuration/presentation/http/controllers/skill.controller';
import { TeamJudgeResourceController } from '@configuration/presentation/http/controllers/team-judge-resource.controller';
import { TerraformStateController } from '@configuration/presentation/http/controllers/terraform-state.controller';
import { TerraformController } from '@configuration/presentation/http/controllers/terraform.controller';
import {
  OIDC_TRUST_CONFIGURATION,
  type OidcTrustConfigurationPort,
} from '@identity/application/ports/oidc-trust-configuration.port';
import {
  TEAM_DEPENDENTS,
  type TeamDependentsPort,
} from '@identity/application/ports/team-dependents.port';
import {
  TEAM_DIRECTORY,
  type TeamDirectoryPort,
} from '@identity/application/ports/team-directory.port';
import { WORKSPACE_ACCESS } from '@identity/application/ports/workspace-access.port';
import { WORKSPACE_READER } from '@identity/application/ports/workspace-reader.port';
import {
  ENABLED_AT_STATIONS,
  type EnabledAtStationsPort,
} from '@lines/application/ports/enabled-at-stations.port';
import {
  LINE_RESOURCES,
  type LineResourcesPort,
} from '@lines/application/ports/line-resources.port';
import { SKILL_TOOLS } from '@lines/application/ports/skill-tools.port';
import {
  STATION_REFERENCE_LOCKS,
  type StationReferenceLocksPort,
} from '@lines/application/ports/station-reference-locks.port';
import type { Provider, Type } from '@nestjs/common';
import { ENV } from '@platform/config/config.constants';
import { publicUrlOf } from '@platform/config/env';
import type { Env } from '@platform/config/env.schema';
import { bindCommandHandler } from '@platform/cqrs/bind-command-handler';
import { bindQueryHandler } from '@platform/cqrs/bind-query-handler';
import { EventSubscribers } from '@platform/events/event-subscribers';
import { IntegrationEventMappers } from '@platform/events/integration-event-mappers';
import { PayloadTypes } from '@platform/events/payload-types';
import { s3ClientsOf } from '@platform/storage/s3-clients';
import {
  RUNNER_CONFIGURATION,
  type RunnerConfigurationPort,
} from '@runners/application/ports/runner-configuration.port';
import {
  RUNNER_READINESS,
  type RunnerReadinessPort,
} from '@runners/application/ports/runner-readiness.port';
import {
  HARNESS_COMMANDS,
  type HarnessCommandsPort,
} from '@runs/application/ports/harness-commands.port';
import {
  HARNESS_LAUNCH,
  type HarnessLaunchPort,
} from '@runs/application/ports/harness-launch.port';
import {
  HARNESS_PROFILE_REVIEW,
  type HarnessProfileReviewPort,
} from '@runs/application/ports/harness-profile-review.port';
import {
  DEFINED_SECRETS,
  type DefinedSecretsPort,
} from '@secrets/application/ports/defined-secrets.port';
import {
  SECRET_CONFIGURATION,
  type SecretConfigurationPort,
} from '@secrets/application/ports/secret-configuration.port';
import {
  SECRET_READINESS,
  type SecretReadinessPort,
} from '@secrets/application/ports/secret-readiness.port';
import {
  SECRET_USE_LOCKS as SECRETS_SECRET_USE_LOCKS,
  type SecretUseLocksPort as SecretsSecretUseLocksPort,
} from '@secrets/application/ports/secret-use-locks.port';
import {
  SECRET_USES,
  type SecretUsesPort,
} from '@secrets/application/ports/secret-uses.port';
import { CLOCK } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import { ID_GENERATOR } from '@shared-kernel/application/ports/id-generator.port';
import { IDEMPOTENT_CREATES } from '@shared-kernel/application/ports/idempotent-creates.port';
import {
  LOGGER,
  type LoggerPort,
} from '@shared-kernel/application/ports/logger.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { TRANSACTION } from '@shared-kernel/application/ports/transaction.port';
import { BUILT_IN_SKILL_KEY_LIST } from '@shared-kernel/domain/built-in-skills';
import { BUILT_IN_SKILLS } from '@work/application/ports/built-in-skills.port';
import { STATION_PROFILES } from '@work/application/ports/station-profiles.port';
import { TEAM_SKILLS } from '@work/application/ports/team-skills.port';

const CONFIGURATION_EVENTS = Symbol('CONFIGURATION_EVENTS');

const CONFIGURATION_DEPENDENTS = Symbol('CONFIGURATION_DEPENDENTS');

const PROFILE_SECRET_USES = Symbol('PROFILE_SECRET_USES');

export const CONFIGURATION_CONTROLLERS: readonly Type[] = [
  SkillController,
  LocalSkillController,
  SkillResourceController,
  HarnessProfileResourceController,
  TeamJudgeResourceController,
  TerraformController,
  TerraformStateController,
];

const adapters: Provider[] = [
  {
    provide: LOCAL_SKILLS,
    inject: [ENV],
    useFactory: (env: Env) => new LocalSkillFiles(publicUrlOf(env)),
  },
  {
    provide: BUILT_IN_SKILLS,
    useFactory: () =>
      new BuiltInSkills(
        new BuiltInSkillFiles(
          BUILT_IN_SKILL_KEY_LIST.map((each) => each.value),
        ),
      ),
  },
  {
    provide: SECRET_NAMES,
    inject: [TEAM_DIRECTORY, DEFINED_SECRETS],
    useFactory: (teams: TeamDirectoryPort, secrets: DefinedSecretsPort) =>
      new WorkspaceSecrets(teams, secrets),
  },
  {
    provide: SECRET_USE_LOCKS,
    inject: [TEAM_DIRECTORY, SECRETS_SECRET_USE_LOCKS],
    useFactory: (teams: TeamDirectoryPort, locks: SecretsSecretUseLocksPort) =>
      new WorkspaceSecretUseLocks(teams, locks),
  },
  {
    provide: SECRETS_AWAITING_VALUE,
    inject: [SECRET_READINESS],
    useFactory: (readiness: SecretReadinessPort) =>
      new WorkspaceSecretsAwaitingValue(readiness),
  },
  { provide: SKILL_COMPILER, useClass: SkillCompiler },
  { provide: TERRAFORM_STATES, useClass: DrizzleTerraformStates },
  { provide: TERRAFORM_STATE_READER, useClass: DrizzleTerraformStateReader },
  {
    provide: TERRAFORM_STATE_BODIES,
    inject: [ENV],
    useFactory: (env: Env) => new S3TerraformStateBodies(s3ClientsOf(env)),
  },
  {
    provide: TerraformStates,
    inject: [TERRAFORM_STATES, ID_GENERATOR],
    useFactory: (states: TerraformStateRepository, ids: IdGeneratorPort) =>
      new TerraformStates(states, ids),
  },
  { provide: SKILL_DEFINITIONS, useClass: DrizzleSkillDefinitions },
  { provide: SKILL_RESOURCES, useClass: DrizzleSkillResources },
  {
    provide: StationReferences,
    inject: [ENABLED_AT_STATIONS, STATION_REFERENCE_LOCKS],
    useFactory: (
      enabledAtStations: EnabledAtStationsPort,
      locks: StationReferenceLocksPort,
    ) => new StationReferences(enabledAtStations, locks),
  },
  {
    provide: HARNESS_REVIEW,
    inject: [HARNESS_PROFILE_REVIEW],
    useFactory: (harnesses: HarnessProfileReviewPort) =>
      new HarnessReviewOfRuns(harnesses),
  },
  {
    provide: HARNESS_PROFILE_COMPILER,
    inject: [HARNESS_REVIEW],
    useFactory: (review: HarnessReviewPort) =>
      new HarnessProfileCompiler(review),
  },
  { provide: HARNESS_PROFILES, useClass: DrizzleHarnessProfiles },
  { provide: TEAM_JUDGES, useClass: DrizzleTeamJudges },
  {
    provide: JUDGE_HARNESS_CHECK,
    inject: [HARNESS_COMMANDS, HARNESS_LAUNCH],
    useFactory: (commands: HarnessCommandsPort, launch: HarnessLaunchPort) =>
      new JudgeHarnesses(commands, launch),
  },
  {
    provide: HARNESS_PROFILE_RESOURCES,
    useClass: DrizzleHarnessProfileResources,
  },
  {
    provide: HarnessProfileViews,
    inject: [
      TEAM_DIRECTORY,
      HARNESS_PROFILE_COMPILER,
      SECRETS_AWAITING_VALUE,
      RUNNER_READINESS,
    ],
    useFactory: (
      teams: TeamDirectoryPort,
      compiler: HarnessProfileCompilerPort,
      awaitingValue: SecretsAwaitingValuePort,
      runners: RunnerReadinessPort,
    ) => new HarnessProfileViews(teams, compiler, awaitingValue, runners),
  },
  {
    provide: ExportableConfigurations,
    inject: [
      TEAM_DIRECTORY,
      LINE_RESOURCES,
      SKILL_RESOURCES,
      EXPORTABLE_MEMORY_SETS,
      INTEGRATION_CONFIGS,
      HOOK_CONFIGS,
      HARNESS_PROFILE_RESOURCES,
      HarnessProfileViews,
      TEAM_JUDGES,
      SECRET_CONFIGURATION,
      RUNNER_CONFIGURATION,
      OIDC_TRUST_CONFIGURATION,
      TERRAFORM_PROVIDER_PIN,
      AGENT_RECORDS,
      ENV,
    ],
    useFactory: (
      teams: TeamDirectoryPort,
      lines: LineResourcesPort,
      skills: SkillResourcesPort,
      memorySets: ExportableMemorySetsPort,
      integrations: IntegrationConfigsPort,
      hooks: HookConfigsPort,
      profiles: HarnessProfileResourcesPort,
      profileViews: HarnessProfileViews,
      judges: TeamJudgeRepository,
      secrets: SecretConfigurationPort,
      runners: RunnerConfigurationPort,
      oidcTrusts: OidcTrustConfigurationPort,
      pin: TerraformProviderPinPort,
      agents: AgentRecordsPort,
      env: Env,
    ) =>
      new ExportableConfigurations(
        teams,
        lines,
        skills,
        memorySets,
        integrations,
        hooks,
        profiles,
        profileViews,
        judges,
        secrets,
        runners,
        oidcTrusts,
        pin,
        agents,
        publicUrlOf(env),
      ),
  },
  {
    provide: TERRAFORM_PROVIDER_PIN,
    useFactory: (): TerraformProviderPinPort => new PinnedTerraformProvider(),
  },
  {
    provide: SkillViews,
    inject: [TEAM_DIRECTORY, SKILL_COMPILER],
    useFactory: (teams: TeamDirectoryPort, compiler: SkillCompilerPort) =>
      new SkillViews(teams, compiler),
  },
];

const handlers: Provider[] = [
  ...bindQueryHandler(TeamSkillsQuery, TeamSkillsHandler, [
    WORKSPACE_ACCESS,
    TeamSkillReading,
  ]),
  ...bindQueryHandler(ReadTerraformStateQuery, ReadTerraformStateHandler, [
    WORKSPACE_ACCESS,
    TERRAFORM_STATE_READER,
    TERRAFORM_STATE_BODIES,
  ]),
  ...bindCommandHandler(
    WriteTerraformStateCommand,
    WriteTerraformStateHandler,
    [
      WORKSPACE_ACCESS,
      TerraformStates,
      TERRAFORM_STATES,
      TERRAFORM_STATE_BODIES,
      ID_GENERATOR,
      CLOCK,
    ],
  ),
  ...bindCommandHandler(LockTerraformStateCommand, LockTerraformStateHandler, [
    WORKSPACE_ACCESS,
    TerraformStates,
    TERRAFORM_STATES,
    CLOCK,
  ]),
  ...bindCommandHandler(
    UnlockTerraformStateCommand,
    UnlockTerraformStateHandler,
    [WORKSPACE_ACCESS, TERRAFORM_STATES],
  ),
  ...bindCommandHandler(CreateSkillCommand, CreateSkillHandler, [
    WORKSPACE_ACCESS,
    TEAM_DIRECTORY,
    SKILL_COMPILER,
    SKILL_DEFINITIONS,
    IDEMPOTENT_CREATES,
    ID_GENERATOR,
    TRANSACTION,
  ]),
  ...bindCommandHandler(UpdateSkillCommand, UpdateSkillHandler, [
    WORKSPACE_ACCESS,
    SKILL_COMPILER,
    SKILL_DEFINITIONS,
    TRANSACTION,
  ]),
  ...bindCommandHandler(DeleteSkillCommand, DeleteSkillHandler, [
    WORKSPACE_ACCESS,
    SKILL_DEFINITIONS,
    StationReferences,
    TRANSACTION,
  ]),
  ...bindCommandHandler(
    CreateHarnessProfileCommand,
    CreateHarnessProfileHandler,
    [
      WORKSPACE_ACCESS,
      TEAM_DIRECTORY,
      HARNESS_PROFILE_COMPILER,
      SECRET_NAMES,
      SECRET_USE_LOCKS,
      HARNESS_PROFILES,
      IDEMPOTENT_CREATES,
      ID_GENERATOR,
      TRANSACTION,
    ],
  ),
  ...bindCommandHandler(
    UpdateHarnessProfileCommand,
    UpdateHarnessProfileHandler,
    [
      WORKSPACE_ACCESS,
      HARNESS_PROFILE_COMPILER,
      SECRET_NAMES,
      SECRET_USE_LOCKS,
      HARNESS_PROFILES,
      TRANSACTION,
    ],
  ),
  ...bindCommandHandler(
    DeleteHarnessProfileCommand,
    DeleteHarnessProfileHandler,
    [
      WORKSPACE_ACCESS,
      HARNESS_PROFILES,
      StationReferences,
      TEAM_JUDGES,
      TRANSACTION,
    ],
  ),
  ...bindCommandHandler(CreateTeamJudgeCommand, CreateTeamJudgeHandler, [
    WORKSPACE_ACCESS,
    TEAM_DIRECTORY,
    HARNESS_PROFILES,
    StationReferences,
    JUDGE_HARNESS_CHECK,
    TEAM_JUDGES,
    IDEMPOTENT_CREATES,
    ID_GENERATOR,
    TRANSACTION,
  ]),
  ...bindCommandHandler(UpdateTeamJudgeCommand, UpdateTeamJudgeHandler, [
    WORKSPACE_ACCESS,
    HARNESS_PROFILES,
    StationReferences,
    JUDGE_HARNESS_CHECK,
    TEAM_JUDGES,
    TRANSACTION,
  ]),
  ...bindCommandHandler(DeleteTeamJudgeCommand, DeleteTeamJudgeHandler, [
    WORKSPACE_ACCESS,
    TEAM_JUDGES,
    TRANSACTION,
  ]),
  ...bindQueryHandler(ReadTeamJudgeQuery, ReadTeamJudgeHandler, [
    WORKSPACE_ACCESS,
    TEAM_DIRECTORY,
    TEAM_JUDGES,
  ]),
  ...bindQueryHandler(ImportTeamJudgeQuery, ImportTeamJudgeHandler, [
    WORKSPACE_ACCESS,
    TEAM_DIRECTORY,
    TEAM_JUDGES,
  ]),
  ...bindQueryHandler(ListTeamJudgesQuery, ListTeamJudgesHandler, [
    WORKSPACE_ACCESS,
    TEAM_DIRECTORY,
    TEAM_JUDGES,
  ]),
  ...bindQueryHandler(ReadHarnessProfileQuery, ReadHarnessProfileHandler, [
    WORKSPACE_ACCESS,
    HARNESS_PROFILE_RESOURCES,
    HarnessProfileViews,
  ]),
  ...bindQueryHandler(ImportHarnessProfileQuery, ImportHarnessProfileHandler, [
    WORKSPACE_ACCESS,
    TEAM_DIRECTORY,
    HARNESS_PROFILE_RESOURCES,
    HarnessProfileViews,
  ]),
  ...bindQueryHandler(
    ListHarnessProfileResourcesQuery,
    ListHarnessProfileResourcesHandler,
    [
      WORKSPACE_ACCESS,
      TEAM_DIRECTORY,
      HARNESS_PROFILE_RESOURCES,
      HarnessProfileViews,
    ],
  ),
  ...bindQueryHandler(ReadSkillQuery, ReadSkillHandler, [
    WORKSPACE_ACCESS,
    SKILL_RESOURCES,
    SkillViews,
  ]),
  ...bindQueryHandler(
    WorkspaceConfigurationQuery,
    WorkspaceConfigurationHandler,
    [WORKSPACE_ACCESS, WORKSPACE_READER, ExportableConfigurations],
  ),
  ...bindQueryHandler(
    ResourceConfigurationQuery,
    ResourceConfigurationHandler,
    [
      WORKSPACE_ACCESS,
      WORKSPACE_READER,
      TEAM_DIRECTORY,
      LINE_RESOURCES,
      SKILL_RESOURCES,
      EXPORTABLE_MEMORY_SETS,
      INTEGRATION_CONFIGS,
      HOOK_CONFIGS,
      HARNESS_PROFILE_RESOURCES,
      SECRET_CONFIGURATION,
      RUNNER_CONFIGURATION,
      OIDC_TRUST_CONFIGURATION,
      ExportableConfigurations,
      TEAM_JUDGES,
      AGENT_RECORDS,
    ],
  ),
  ...bindQueryHandler(ImportSkillQuery, ImportSkillHandler, [
    WORKSPACE_ACCESS,
    TEAM_DIRECTORY,
    SKILL_RESOURCES,
    SkillViews,
  ]),
  ...bindQueryHandler(ListSkillResourcesQuery, ListSkillResourcesHandler, [
    WORKSPACE_ACCESS,
    TEAM_DIRECTORY,
    SKILL_RESOURCES,
    SkillViews,
  ]),
];

const published: Provider[] = [
  { provide: TEAM_SKILL_FOLDERS, useClass: DrizzleTeamSkillFolders },
  {
    provide: TeamSkillReading,
    inject: [TEAM_SKILL_FOLDERS, SKILL_COMPILER],
    useFactory: (folders: TeamSkillFoldersPort, reading: SkillCompilerPort) =>
      new TeamSkillReading(folders, reading),
  },
  DrizzleSkillDependents,
  DrizzleHarnessProfileDependents,
  DrizzleTeamJudgeDependents,
  {
    provide: CONFIGURATION_DEPENDENTS,
    inject: [
      TEAM_DEPENDENTS,
      DrizzleSkillDependents,
      DrizzleHarnessProfileDependents,
      DrizzleTeamJudgeDependents,
    ],
    useFactory: (
      dependents: TeamDependentsPort,
      skills: DrizzleSkillDependents,
      profiles: DrizzleHarnessProfileDependents,
      judges: DrizzleTeamJudgeDependents,
    ) => {
      dependents.register(skills);
      dependents.register(profiles);
      dependents.register(judges);
      return true;
    },
  },
  {
    provide: TEAM_JUDGE_READINGS,
    inject: [TEAM_JUDGES, HARNESS_PROFILES, JUDGE_HARNESS_CHECK],
    useFactory: (
      judges: TeamJudgeRepository,
      profiles: HarnessProfileRepository,
      harnesses: JudgeHarnessCheck,
    ) => new TeamJudgeReadings(judges, profiles, harnesses),
  },
  {
    provide: PROFILE_SECRET_USES,
    inject: [SECRET_USES, TEAM_DIRECTORY, HARNESS_PROFILE_RESOURCES],
    useFactory: (
      uses: SecretUsesPort,
      teams: TeamDirectoryPort,
      profiles: HarnessProfileResourcesPort,
    ) => {
      uses.register(new ProfileSecretUses(teams, profiles));
      return true;
    },
  },
  {
    provide: STATION_PROFILES,
    inject: [HARNESS_PROFILE_RESOURCES],
    useFactory: (resources: HarnessProfileResourcesPort) =>
      new StationProfiles(resources),
  },
  {
    provide: TEAM_SKILLS,
    inject: [TeamSkillReading, SECRET_NAMES],
    useFactory: (skills: TeamSkillReading, secrets: SecretNamesPort) =>
      new TeamSkills(new ReadySkills(skills, secrets)),
  },
  {
    provide: TEAM_CONFIGURATION,
    inject: [TeamSkillReading, HOOK_CONFIGS, INTEGRATION_CONFIGS],
    useFactory: (
      skills: TeamSkillReading,
      hooks: HookConfigsPort,
      integrations: IntegrationConfigsPort,
    ) => new TeamConfiguration(skills, hooks, integrations),
  },
  {
    provide: TEAM_SKILL_KEYS,
    inject: [TeamSkillReading, SECRET_NAMES],
    useFactory: (skills: TeamSkillReading, secrets: SecretNamesPort) =>
      new TeamSkillKeys(new ReadySkills(skills, secrets)),
  },
  {
    provide: SKILL_TOOLS,
    inject: [SKILL_RESOURCES, SkillViews, LOGGER],
    useFactory: (
      resources: SkillResourcesPort,
      views: SkillViews,
      logger: LoggerPort,
    ) => new StationSkillTools(resources, views, logger),
  },
  { provide: STATION_SOURCE_EDITS, useClass: HclStationSourceEdits },
];

export const CONFIGURATION_PROVIDERS: readonly Provider[] = [
  {
    provide: CONFIGURATION_EVENTS,
    inject: [
      PayloadTypes,
      IntegrationEventMappers,
      EventSubscribers,
      SKILL_DEFINITIONS,
      HARNESS_PROFILES,
      TRANSACTION,
      TERRAFORM_STATES,
      TERRAFORM_STATE_BODIES,
    ],
    useFactory: (
      types: PayloadTypes,
      mappers: IntegrationEventMappers,
      subscribers: EventSubscribers,
      skills: SkillDefinitionRepository,
      profiles: HarnessProfileRepository,
      transaction: TransactionPort,
      states: TerraformStateRepository,
      bodies: TerraformStateBodiesPort,
    ) => {
      types.register('configuration', CONFIGURATION_PAYLOAD_TYPES);
      mappers.register(CONFIGURATION_EVENT_MAPPERS);
      subscribers.register(
        configurationSubscribers(
          new DeleteTeamSkills(skills, transaction),
          new DeleteTeamProfiles(profiles, transaction),
          new DeleteWorkspaceStates(states, bodies, transaction),
          new PruneStateBodies(bodies),
        ),
      );
      return true;
    },
  },
  ...adapters,
  ...handlers,
  ...published,
];

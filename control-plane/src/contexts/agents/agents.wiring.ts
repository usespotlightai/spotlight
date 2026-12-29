import { AddAgentCommand } from '@agents/application/commands/add-agent.command';
import { AdoptAgentCommand } from '@agents/application/commands/adopt-agent.command';
import { ChangeAgentCommand } from '@agents/application/commands/change-agent.command';
import { DeclareAgentCommand } from '@agents/application/commands/declare-agent.command';
import { DeleteAgentCommand } from '@agents/application/commands/delete-agent.command';
import { AddAgentHandler } from '@agents/application/commands/handlers/add-agent.handler';
import { AdoptAgentHandler } from '@agents/application/commands/handlers/adopt-agent.handler';
import { ChangeAgentHandler } from '@agents/application/commands/handlers/change-agent.handler';
import { DeclareAgentHandler } from '@agents/application/commands/handlers/declare-agent.handler';
import { DeleteAgentHandler } from '@agents/application/commands/handlers/delete-agent.handler';
import { PauseAgentHandler } from '@agents/application/commands/handlers/pause-agent.handler';
import { RemoveAgentHandler } from '@agents/application/commands/handlers/remove-agent.handler';
import { ResumeAgentHandler } from '@agents/application/commands/handlers/resume-agent.handler';
import { PauseAgentCommand } from '@agents/application/commands/pause-agent.command';
import { RemoveAgentCommand } from '@agents/application/commands/remove-agent.command';
import { ResumeAgentCommand } from '@agents/application/commands/resume-agent.command';
import { AGENTS_EVENT_MAPPERS } from '@agents/application/integration-events/agents.event-mappers';
import { AGENT_COMPILER } from '@agents/application/ports/agent-compiler.port';
import { AGENT_RECORDS } from '@agents/application/ports/agent-records.port';
import { AGENTS } from '@agents/application/ports/agents.port';
import {
  HARNESSES,
  type HarnessesPort,
} from '@agents/application/ports/harnesses.port';
import { PEOPLE, type PeoplePort } from '@agents/application/ports/people.port';
import { ImportAgentHandler } from '@agents/application/queries/handlers/import-agent.handler';
import { ListAgentResourcesHandler } from '@agents/application/queries/handlers/list-agent-resources.handler';
import { ListAgentsHandler } from '@agents/application/queries/handlers/list-agents.handler';
import { ReadAgentResourceHandler } from '@agents/application/queries/handlers/read-agent-resource.handler';
import { ReadAgentHandler } from '@agents/application/queries/handlers/read-agent.handler';
import { ImportAgentQuery } from '@agents/application/queries/import-agent.query';
import { ListAgentResourcesQuery } from '@agents/application/queries/list-agent-resources.query';
import { ListAgentsQuery } from '@agents/application/queries/list-agents.query';
import { ReadAgentResourceQuery } from '@agents/application/queries/read-agent-resource.query';
import { ReadAgentQuery } from '@agents/application/queries/read-agent.query';
import { AgentCeiling } from '@agents/application/services/agent-ceiling.service';
import { AgentDirectory } from '@agents/application/services/agent-directory.service';
import { AgentRecords } from '@agents/application/services/agent-records.service';
import { AgentResources } from '@agents/application/services/agent-resources.service';
import { ChangeAgent } from '@agents/application/services/change-agent.service';
import { DeleteAgents } from '@agents/application/services/delete-agents.service';
import { SeenAgents } from '@agents/application/services/seen-agents.service';
import { SettleHarnesses } from '@agents/application/services/settle-harnesses.service';
import {
  AGENT_REPOSITORY,
  type AgentRepository,
} from '@agents/domain/repositories/agent.repository';
import { ROUTINE_REPOSITORY } from '@agents/domain/repositories/routine.repository';
import { Harnesses } from '@agents/infrastructure/acl/harnesses.adapter';
import { People } from '@agents/infrastructure/acl/people.adapter';
import { CronRoutineCalendar } from '@agents/infrastructure/calendar/cron-routine-calendar';
import { AgentCompiler } from '@agents/infrastructure/compilers/agent.compile';
import { AGENTS_PAYLOAD_TYPES } from '@agents/infrastructure/events/agents-payload-types';
import { DrizzleDeclaredAgents } from '@agents/infrastructure/persistence/drizzle/readers/declared-agents.reader';
import { DrizzleAgents } from '@agents/infrastructure/persistence/drizzle/repositories/agent.repository';
import { agentsSubscribers } from '@agents/presentation/events/agents.subscribers';
import { AgentResourceController } from '@agents/presentation/http/controllers/agent-resource.controller';
import { TeamAgentsController } from '@agents/presentation/http/controllers/team-agents.controller';
import { AGENTS_CHANGE_NOTICES } from '@agents/presentation/live/agents.change-notices';
import {
  TEAM_DEPENDENTS,
  type TeamDependentsPort,
} from '@identity/application/ports/team-dependents.port';
import { TEAM_DIRECTORY } from '@identity/application/ports/team-directory.port';
import {
  WORKSPACE_ACCESS,
  type WorkspaceAccessPort,
} from '@identity/application/ports/workspace-access.port';
import {
  WORKSPACE_DEPENDENTS,
  type WorkspaceDependentsPort,
} from '@identity/application/ports/workspace-dependents.port';
import { LINES, type LinesPort } from '@lines/application/ports/lines.port';
import { STATION_REFERENCE_LOCKS } from '@lines/application/ports/station-reference-locks.port';
import type { Provider, Type } from '@nestjs/common';
import { bindCommandHandler } from '@platform/cqrs/bind-command-handler';
import { bindQueryHandler } from '@platform/cqrs/bind-query-handler';
import { EventSubscribers } from '@platform/events/event-subscribers';
import { IntegrationEventMappers } from '@platform/events/integration-event-mappers';
import { PayloadTypes } from '@platform/events/payload-types';
import { ChangeNotices } from '@platform/live/change-notices';
import {
  RUNNER_READER,
  type RunnerReaderPort,
} from '@runners/application/ports/runner-reader.port';
import {
  RUNNER_READINESS,
  type RunnerReadinessPort,
} from '@runners/application/ports/runner-readiness.port';
import {
  HARNESS_LAUNCH,
  type HarnessLaunchPort,
} from '@runs/application/ports/harness-launch.port';
import {
  CLOCK,
  type ClockPort,
} from '@shared-kernel/application/ports/clock.port';
import { ID_GENERATOR } from '@shared-kernel/application/ports/id-generator.port';
import { IDEMPOTENT_CREATES } from '@shared-kernel/application/ports/idempotent-creates.port';
import { TRANSACTION } from '@shared-kernel/application/ports/transaction.port';

const AGENTS_EVENTS = Symbol('AGENTS_EVENTS');

const AGENT_DEPENDENTS = Symbol('AGENT_DEPENDENTS');

export const AGENTS_CONTROLLERS: readonly Type[] = [
  AgentResourceController,
  TeamAgentsController,
];

export const AGENTS_PROVIDERS: readonly Provider[] = [
  { provide: AGENT_REPOSITORY, useClass: DrizzleAgents },

  DrizzleDeclaredAgents,

  {
    provide: PEOPLE,
    inject: [WORKSPACE_ACCESS],
    useFactory: (access: WorkspaceAccessPort) => new People(access),
  },

  {
    provide: HARNESSES,
    inject: [HARNESS_LAUNCH, RUNNER_READER, RUNNER_READINESS],
    useFactory: (
      launch: HarnessLaunchPort,
      runners: RunnerReaderPort,
      readiness: RunnerReadinessPort,
    ) => new Harnesses(launch, runners, readiness),
  },

  {
    provide: AGENT_COMPILER,
    inject: [HARNESSES],
    useFactory: (harnesses: HarnessesPort) =>
      new AgentCompiler(harnesses, new CronRoutineCalendar()),
  },

  {
    provide: AGENTS,
    inject: [AGENT_REPOSITORY, LINES, AgentCeiling],
    useFactory: (
      agents: AgentRepository,
      lines: LinesPort,
      ceiling: AgentCeiling,
    ) => new AgentDirectory(agents, lines, ceiling),
  },

  {
    provide: AGENT_RECORDS,
    inject: [AGENT_REPOSITORY],
    useFactory: (agents: AgentRepository) => new AgentRecords(agents),
  },

  {
    provide: AgentResources,
    inject: [AGENT_REPOSITORY, LINES],
    useFactory: (agents: AgentRepository, lines: LinesPort) =>
      new AgentResources(agents, lines),
  },

  {
    provide: ChangeAgent,
    inject: [PEOPLE, AGENT_REPOSITORY, CLOCK],
    useFactory: (
      people: PeoplePort,
      agents: AgentRepository,
      clock: ClockPort,
    ) => new ChangeAgent(people, agents, clock),
  },

  {
    provide: SettleHarnesses,
    inject: [AGENT_REPOSITORY, HARNESSES, CLOCK],
    useFactory: (
      agents: AgentRepository,
      harnesses: HarnessesPort,
      clock: ClockPort,
    ) => new SettleHarnesses(agents, harnesses, clock),
  },

  {
    provide: DeleteAgents,
    inject: [AGENT_REPOSITORY, CLOCK],
    useFactory: (agents: AgentRepository, clock: ClockPort) =>
      new DeleteAgents(agents, clock),
  },

  {
    provide: AGENT_DEPENDENTS,
    inject: [TEAM_DEPENDENTS, WORKSPACE_DEPENDENTS, DrizzleDeclaredAgents],
    useFactory: (
      teams: TeamDependentsPort,
      workspaces: WorkspaceDependentsPort,
      declared: DrizzleDeclaredAgents,
    ) => {
      teams.register(declared);
      workspaces.register(declared);
      return true;
    },
  },

  {
    provide: AGENTS_EVENTS,
    inject: [
      PayloadTypes,
      IntegrationEventMappers,
      ChangeNotices,
      EventSubscribers,
      SettleHarnesses,
      DeleteAgents,
    ],
    useFactory: (
      types: PayloadTypes,
      mappers: IntegrationEventMappers,
      notices: ChangeNotices,
      subscribers: EventSubscribers,
      harnesses: SettleHarnesses,
      deleting: DeleteAgents,
    ) => {
      types.register('agents', AGENTS_PAYLOAD_TYPES);
      mappers.register(AGENTS_EVENT_MAPPERS);
      notices.register(AGENTS_CHANGE_NOTICES);
      subscribers.register(agentsSubscribers(harnesses, deleting));
      return true;
    },
  },

  ...bindCommandHandler(AddAgentCommand, AddAgentHandler, [
    PEOPLE,
    HARNESSES,
    AGENT_REPOSITORY,
    ID_GENERATOR,
    TRANSACTION,
    CLOCK,
  ]),
  ...bindCommandHandler(ChangeAgentCommand, ChangeAgentHandler, [
    ChangeAgent,
    HARNESSES,
    AGENT_REPOSITORY,
    STATION_REFERENCE_LOCKS,
    TRANSACTION,
  ]),
  ...bindCommandHandler(PauseAgentCommand, PauseAgentHandler, [ChangeAgent]),
  ...bindCommandHandler(ResumeAgentCommand, ResumeAgentHandler, [ChangeAgent]),
  ...bindCommandHandler(DeleteAgentCommand, DeleteAgentHandler, [ChangeAgent]),
  ...bindCommandHandler(DeclareAgentCommand, DeclareAgentHandler, [
    WORKSPACE_ACCESS,
    TEAM_DIRECTORY,
    AGENT_COMPILER,
    HARNESSES,
    AGENT_REPOSITORY,
    STATION_REFERENCE_LOCKS,
    IDEMPOTENT_CREATES,
    ID_GENERATOR,
    TRANSACTION,
    CLOCK,
  ]),
  ...bindCommandHandler(AdoptAgentCommand, AdoptAgentHandler, [
    WORKSPACE_ACCESS,
    AGENT_COMPILER,
    AGENT_REPOSITORY,
    ROUTINE_REPOSITORY,
    STATION_REFERENCE_LOCKS,
    TRANSACTION,
    CLOCK,
  ]),
  ...bindCommandHandler(RemoveAgentCommand, RemoveAgentHandler, [
    WORKSPACE_ACCESS,
    AGENT_REPOSITORY,
    CLOCK,
  ]),
  ...bindQueryHandler(ListAgentsQuery, ListAgentsHandler, [
    PEOPLE,
    AGENT_REPOSITORY,
    AgentCeiling,
  ]),
  ...bindQueryHandler(ReadAgentQuery, ReadAgentHandler, [
    SeenAgents,
    AgentCeiling,
  ]),
  ...bindQueryHandler(ReadAgentResourceQuery, ReadAgentResourceHandler, [
    WORKSPACE_ACCESS,
    TEAM_DIRECTORY,
    AGENT_REPOSITORY,
    AgentResources,
  ]),
  ...bindQueryHandler(ImportAgentQuery, ImportAgentHandler, [
    WORKSPACE_ACCESS,
    TEAM_DIRECTORY,
    AGENT_REPOSITORY,
    AgentResources,
  ]),
  ...bindQueryHandler(ListAgentResourcesQuery, ListAgentResourcesHandler, [
    WORKSPACE_ACCESS,
    TEAM_DIRECTORY,
    AgentResources,
  ]),
];

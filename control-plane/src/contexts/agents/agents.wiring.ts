import { AGENTS_EVENT_MAPPERS } from '@agents/application/integration-events/agents.event-mappers';
import { AGENT_RECORDS } from '@agents/application/ports/agent-records.port';
import { AGENTS } from '@agents/application/ports/agents.port';
import {
  HARNESSES,
  type HarnessesPort,
} from '@agents/application/ports/harnesses.port';
import { AgentDirectory } from '@agents/application/services/agent-directory.service';
import { AgentRecords } from '@agents/application/services/agent-records.service';
import { DeleteAgents } from '@agents/application/services/delete-agents.service';
import { SettleHarnesses } from '@agents/application/services/settle-harnesses.service';
import {
  AGENT_REPOSITORY,
  type AgentRepository,
} from '@agents/domain/repositories/agent.repository';
import { Harnesses } from '@agents/infrastructure/acl/harnesses.adapter';
import { AGENTS_PAYLOAD_TYPES } from '@agents/infrastructure/events/agents-payload-types';
import { DrizzleDeclaredAgents } from '@agents/infrastructure/persistence/drizzle/readers/declared-agents.reader';
import { DrizzleAgents } from '@agents/infrastructure/persistence/drizzle/repositories/agent.repository';
import { agentsSubscribers } from '@agents/presentation/events/agents.subscribers';
import { AGENTS_CHANGE_NOTICES } from '@agents/presentation/live/agents.change-notices';
import {
  TEAM_DEPENDENTS,
  type TeamDependentsPort,
} from '@identity/application/ports/team-dependents.port';
import {
  WORKSPACE_DEPENDENTS,
  type WorkspaceDependentsPort,
} from '@identity/application/ports/workspace-dependents.port';
import { LINES, type LinesPort } from '@lines/application/ports/lines.port';
import type { Provider } from '@nestjs/common';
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

const AGENTS_EVENTS = Symbol('AGENTS_EVENTS');

const AGENT_DEPENDENTS = Symbol('AGENT_DEPENDENTS');

export const AGENTS_PROVIDERS: readonly Provider[] = [
  { provide: AGENT_REPOSITORY, useClass: DrizzleAgents },

  DrizzleDeclaredAgents,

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
    provide: AGENTS,
    inject: [AGENT_REPOSITORY, LINES],
    useFactory: (agents: AgentRepository, lines: LinesPort) =>
      new AgentDirectory(agents, lines),
  },

  {
    provide: AGENT_RECORDS,
    inject: [AGENT_REPOSITORY],
    useFactory: (agents: AgentRepository) => new AgentRecords(agents),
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
];

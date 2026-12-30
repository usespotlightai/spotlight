import { CancelRoutineCommand } from '@agents/application/commands/cancel-routine.command';
import { ChangeRoutineCommand } from '@agents/application/commands/change-routine.command';
import { CancelRoutineHandler } from '@agents/application/commands/handlers/cancel-routine.handler';
import { ChangeRoutineHandler } from '@agents/application/commands/handlers/change-routine.handler';
import { PlanRoutineHandler } from '@agents/application/commands/handlers/plan-routine.handler';
import { RestoreNotebookHandler } from '@agents/application/commands/handlers/restore-notebook.handler';
import { ResumeRoutineHandler } from '@agents/application/commands/handlers/resume-routine.handler';
import { ReviseNotebookHandler } from '@agents/application/commands/handlers/revise-notebook.handler';
import { PlanRoutineCommand } from '@agents/application/commands/plan-routine.command';
import { RestoreNotebookCommand } from '@agents/application/commands/restore-notebook.command';
import { ResumeRoutineCommand } from '@agents/application/commands/resume-routine.command';
import { ReviseNotebookCommand } from '@agents/application/commands/revise-notebook.command';
import { AGENT_SPENDING } from '@agents/application/ports/agent-spending.port';
import { HAPPENINGS } from '@agents/application/ports/happenings.port';
import { NOTEBOOKS } from '@agents/application/ports/notebooks.port';
import { PEOPLE, type PeoplePort } from '@agents/application/ports/people.port';
import {
  QUESTION_RUNS,
  type QuestionRunsPort,
} from '@agents/application/ports/question-runs.port';
import {
  ROUTINE_WAKE_UPS,
  type RoutineWakeUpsPort,
} from '@agents/application/ports/routine-wake-ups.port';
import { ROUTINES } from '@agents/application/ports/routines.port';
import { WAKE_UPS } from '@agents/application/ports/wake-ups.port';
import { ListNotebookRevisionsHandler } from '@agents/application/queries/handlers/list-notebook-revisions.handler';
import { ListRoutinesHandler } from '@agents/application/queries/handlers/list-routines.handler';
import { ListWakeUpsHandler } from '@agents/application/queries/handlers/list-wake-ups.handler';
import { ReadAgentSpendingHandler } from '@agents/application/queries/handlers/read-agent-spending.handler';
import { ReadNotebookRevisionHandler } from '@agents/application/queries/handlers/read-notebook-revision.handler';
import { ReadNotebookHandler } from '@agents/application/queries/handlers/read-notebook.handler';
import { ListNotebookRevisionsQuery } from '@agents/application/queries/list-notebook-revisions.query';
import { ListRoutinesQuery } from '@agents/application/queries/list-routines.query';
import { ListWakeUpsQuery } from '@agents/application/queries/list-wake-ups.query';
import { ReadAgentSpendingQuery } from '@agents/application/queries/read-agent-spending.query';
import { ReadNotebookRevisionQuery } from '@agents/application/queries/read-notebook-revision.query';
import { ReadNotebookQuery } from '@agents/application/queries/read-notebook.query';
import { AdmitWakeUps } from '@agents/application/services/admit-wake-ups.service';
import { AgentCeiling } from '@agents/application/services/agent-ceiling.service';
import { AgentNotebooks } from '@agents/application/services/agent-notebooks.service';
import { AgentRoutines } from '@agents/application/services/agent-routines.service';
import { AgentWakeUps } from '@agents/application/services/agent-wake-ups.service';
import { AgentsUpkeep } from '@agents/application/services/agents-upkeep.service';
import { DeclaredRoutines } from '@agents/application/services/declared-routines.service';
import { ForgetAgents } from '@agents/application/services/forget-agents.service';
import { LateQuestions } from '@agents/application/services/late-questions.service';
import { OutsideHappenings } from '@agents/application/services/outside-happenings.service';
import { RequestWakeUps } from '@agents/application/services/request-wake-ups.service';
import { RoutineTurns } from '@agents/application/services/routine-turns.service';
import { RunCharges } from '@agents/application/services/run-charges.service';
import { SeenAgents } from '@agents/application/services/seen-agents.service';
import {
  AGENT_SPEND_REPOSITORY,
  type AgentSpendRepository,
} from '@agents/domain/repositories/agent-spend.repository';
import {
  AGENT_REPOSITORY,
  type AgentRepository,
} from '@agents/domain/repositories/agent.repository';
import {
  NOTEBOOK_REPOSITORY,
  type NotebookRepository,
} from '@agents/domain/repositories/notebook.repository';
import {
  ROUTINE_REPOSITORY,
  type RoutineRepository,
} from '@agents/domain/repositories/routine.repository';
import {
  WAKE_UP_REPOSITORY,
  type WakeUpRepository,
} from '@agents/domain/repositories/wake-up.repository';
import { CronRoutineCalendar } from '@agents/infrastructure/calendar/cron-routine-calendar';
import { DrizzleRoutineWakeUps } from '@agents/infrastructure/persistence/drizzle/readers/routine-wake-ups.reader';
import { DrizzleAgentSpends } from '@agents/infrastructure/persistence/drizzle/repositories/agent-spend.repository';
import { DrizzleNotebooks } from '@agents/infrastructure/persistence/drizzle/repositories/notebook.repository';
import { DrizzleRoutines } from '@agents/infrastructure/persistence/drizzle/repositories/routine.repository';
import { DrizzleWakeUps } from '@agents/infrastructure/persistence/drizzle/repositories/wake-up.repository';
import { agentsWorkSubscribers } from '@agents/presentation/events/agents-work.subscribers';
import { AgentActivityController } from '@agents/presentation/http/controllers/agent-activity.controller';
import { NotebookController } from '@agents/presentation/http/controllers/notebook.controller';
import { RoutinesController } from '@agents/presentation/http/controllers/routines.controller';
import type { Provider, Type } from '@nestjs/common';
import { bindCommandHandler } from '@platform/cqrs/bind-command-handler';
import { bindQueryHandler } from '@platform/cqrs/bind-query-handler';
import { EventSubscribers } from '@platform/events/event-subscribers';
import { PendingJobWorker } from '@platform/workers/pending-job.worker';
import {
  RUN_FACTS,
  type RunFactsPort,
} from '@runs/application/ports/run-facts.port';
import { RUNS, type RunsPort } from '@runs/application/ports/runs.port';
import {
  CLOCK,
  type ClockPort,
} from '@shared-kernel/application/ports/clock.port';
import {
  ID_GENERATOR,
  type IdGeneratorPort,
} from '@shared-kernel/application/ports/id-generator.port';
import {
  LOGGER,
  type LoggerPort,
} from '@shared-kernel/application/ports/logger.port';
import {
  TRANSACTION,
  type TransactionPort,
} from '@shared-kernel/application/ports/transaction.port';

export const AGENTS_WORK_CONTROLLERS: readonly Type[] = [
  AgentActivityController,
  NotebookController,
  RoutinesController,
];

const CALENDAR = new CronRoutineCalendar();

const AGENTS_WORK_EVENTS = Symbol('AGENTS_WORK_EVENTS');

export const AGENTS_WORK_PROVIDERS: readonly Provider[] = [
  { provide: NOTEBOOK_REPOSITORY, useClass: DrizzleNotebooks },
  { provide: WAKE_UP_REPOSITORY, useClass: DrizzleWakeUps },
  { provide: AGENT_SPEND_REPOSITORY, useClass: DrizzleAgentSpends },
  { provide: ROUTINE_REPOSITORY, useClass: DrizzleRoutines },
  { provide: ROUTINE_WAKE_UPS, useClass: DrizzleRoutineWakeUps },
  {
    provide: AgentCeiling,
    inject: [AGENT_REPOSITORY, AGENT_SPEND_REPOSITORY, CLOCK],
    useFactory: (
      agents: AgentRepository,
      spends: AgentSpendRepository,
      clock: ClockPort,
    ) => new AgentCeiling(agents, spends, clock),
  },

  {
    provide: SeenAgents,
    inject: [PEOPLE, AGENT_REPOSITORY],
    useFactory: (people: PeoplePort, agents: AgentRepository) =>
      new SeenAgents(people, agents),
  },

  {
    provide: RequestWakeUps,
    inject: [
      AGENT_REPOSITORY,
      AgentCeiling,
      WAKE_UP_REPOSITORY,
      ID_GENERATOR,
      TRANSACTION,
      CLOCK,
    ],
    useFactory: (
      agents: AgentRepository,
      ceiling: AgentCeiling,
      wakeUps: WakeUpRepository,
      ids: IdGeneratorPort,
      transaction: TransactionPort,
      clock: ClockPort,
    ) => new RequestWakeUps(agents, ceiling, wakeUps, ids, transaction, clock),
  },

  {
    provide: RunCharges,
    inject: [
      AGENT_REPOSITORY,
      AGENT_SPEND_REPOSITORY,
      WAKE_UP_REPOSITORY,
      RUN_FACTS,
      TRANSACTION,
      CLOCK,
    ],
    useFactory: (
      agents: AgentRepository,
      spends: AgentSpendRepository,
      wakeUps: WakeUpRepository,
      runs: RunFactsPort,
      transaction: TransactionPort,
      clock: ClockPort,
    ) => new RunCharges(agents, spends, wakeUps, runs, transaction, clock),
  },

  {
    provide: AdmitWakeUps,
    inject: [
      AGENT_REPOSITORY,
      AGENT_SPEND_REPOSITORY,
      WAKE_UP_REPOSITORY,
      TRANSACTION,
      CLOCK,
    ],
    useFactory: (
      agents: AgentRepository,
      spends: AgentSpendRepository,
      wakeUps: WakeUpRepository,
      transaction: TransactionPort,
      clock: ClockPort,
    ) => new AdmitWakeUps(agents, spends, wakeUps, transaction, clock),
  },

  {
    provide: DeclaredRoutines,
    inject: [
      AGENT_REPOSITORY,
      ROUTINE_REPOSITORY,
      ID_GENERATOR,
      TRANSACTION,
      CLOCK,
    ],
    useFactory: (
      agents: AgentRepository,
      routines: RoutineRepository,
      ids: IdGeneratorPort,
      transaction: TransactionPort,
      clock: ClockPort,
    ) =>
      new DeclaredRoutines(agents, routines, CALENDAR, ids, transaction, clock),
  },

  {
    provide: RoutineTurns,
    inject: [
      AGENT_REPOSITORY,
      PEOPLE,
      AgentCeiling,
      ROUTINE_REPOSITORY,
      ROUTINE_WAKE_UPS,
      RequestWakeUps,
      CLOCK,
    ],
    useFactory: (
      agents: AgentRepository,
      people: PeoplePort,
      ceiling: AgentCeiling,
      routines: RoutineRepository,
      wakeUps: RoutineWakeUpsPort,
      requests: RequestWakeUps,
      clock: ClockPort,
    ) =>
      new RoutineTurns(
        agents,
        people,
        ceiling,
        routines,
        wakeUps,
        requests,
        CALENDAR,
        clock,
      ),
  },

  {
    provide: LateQuestions,
    inject: [WAKE_UP_REPOSITORY, RUN_FACTS, RUNS, QUESTION_RUNS, TRANSACTION],
    useFactory: (
      wakeUps: WakeUpRepository,
      facts: RunFactsPort,
      runs: RunsPort,
      questions: QuestionRunsPort,
      transaction: TransactionPort,
    ) => new LateQuestions(wakeUps, facts, runs, questions, transaction),
  },

  {
    provide: AgentsUpkeep,
    inject: [
      WAKE_UP_REPOSITORY,
      AGENT_SPEND_REPOSITORY,
      AgentCeiling,
      RunCharges,
      RUN_FACTS,
      CLOCK,
      LateQuestions,
    ],
    useFactory: (
      wakeUps: WakeUpRepository,
      spends: AgentSpendRepository,
      ceiling: AgentCeiling,
      charges: RunCharges,
      runs: RunFactsPort,
      clock: ClockPort,
      questions: LateQuestions,
    ) =>
      new AgentsUpkeep(
        wakeUps,
        spends,
        ceiling,
        charges,
        runs,
        clock,
        questions,
      ),
  },

  {
    provide: AgentRoutines,
    inject: [
      AGENT_REPOSITORY,
      ROUTINE_REPOSITORY,
      ID_GENERATOR,
      TRANSACTION,
      CLOCK,
    ],
    useFactory: (
      agents: AgentRepository,
      routines: RoutineRepository,
      ids: IdGeneratorPort,
      transaction: TransactionPort,
      clock: ClockPort,
    ) => new AgentRoutines(agents, routines, CALENDAR, ids, transaction, clock),
  },

  {
    provide: NOTEBOOKS,
    inject: [AGENT_REPOSITORY, NOTEBOOK_REPOSITORY, TRANSACTION, CLOCK],
    useFactory: (
      agents: AgentRepository,
      notebooks: NotebookRepository,
      transaction: TransactionPort,
      clock: ClockPort,
    ) => new AgentNotebooks(agents, notebooks, transaction, clock),
  },

  {
    provide: WAKE_UPS,
    inject: [
      RequestWakeUps,
      AGENT_REPOSITORY,
      WAKE_UP_REPOSITORY,
      RunCharges,
      TRANSACTION,
      CLOCK,
    ],
    useFactory: (
      requests: RequestWakeUps,
      agents: AgentRepository,
      wakeUps: WakeUpRepository,
      charges: RunCharges,
      transaction: TransactionPort,
      clock: ClockPort,
    ) =>
      new AgentWakeUps(requests, agents, wakeUps, charges, transaction, clock),
  },

  {
    provide: HAPPENINGS,
    inject: [ROUTINE_REPOSITORY, RequestWakeUps],
    useFactory: (routines: RoutineRepository, requests: RequestWakeUps) =>
      new OutsideHappenings(routines, requests),
  },

  { provide: ROUTINES, useExisting: AgentRoutines },
  { provide: AGENT_SPENDING, useExisting: RunCharges },

  {
    provide: PendingJobWorker,
    inject: [RoutineTurns, AgentsUpkeep, LOGGER],
    useFactory: (
      turns: RoutineTurns,
      upkeep: AgentsUpkeep,
      logger: LoggerPort,
    ) => new PendingJobWorker([turns, upkeep], logger),
  },

  {
    provide: ForgetAgents,
    inject: [
      NOTEBOOK_REPOSITORY,
      ROUTINE_REPOSITORY,
      AGENT_SPEND_REPOSITORY,
      WAKE_UP_REPOSITORY,
      CLOCK,
    ],
    useFactory: (
      notebooks: NotebookRepository,
      routines: RoutineRepository,
      spends: AgentSpendRepository,
      wakeUps: WakeUpRepository,
      clock: ClockPort,
    ) => new ForgetAgents(notebooks, routines, spends, wakeUps, clock),
  },

  {
    provide: AGENTS_WORK_EVENTS,
    inject: [
      EventSubscribers,
      AdmitWakeUps,
      AgentCeiling,
      RunCharges,
      DeclaredRoutines,
      RoutineTurns,
      ForgetAgents,
    ],
    useFactory: (
      subscribers: EventSubscribers,
      admitting: AdmitWakeUps,
      ceiling: AgentCeiling,
      charges: RunCharges,
      declared: DeclaredRoutines,
      turns: RoutineTurns,
      forget: ForgetAgents,
    ) => {
      subscribers.register(
        agentsWorkSubscribers(
          admitting,
          ceiling,
          charges,
          declared,
          turns,
          forget,
        ),
      );

      return true;
    },
  },

  ...bindCommandHandler(ReviseNotebookCommand, ReviseNotebookHandler, [
    SeenAgents,
    NOTEBOOKS,
  ]),
  ...bindCommandHandler(RestoreNotebookCommand, RestoreNotebookHandler, [
    SeenAgents,
    NOTEBOOK_REPOSITORY,
    NOTEBOOKS,
  ]),
  ...bindCommandHandler(PlanRoutineCommand, PlanRoutineHandler, [
    SeenAgents,
    ROUTINES,
  ]),
  ...bindCommandHandler(ChangeRoutineCommand, ChangeRoutineHandler, [
    SeenAgents,
    ROUTINES,
  ]),
  ...bindCommandHandler(CancelRoutineCommand, CancelRoutineHandler, [
    SeenAgents,
    ROUTINES,
  ]),
  ...bindCommandHandler(ResumeRoutineCommand, ResumeRoutineHandler, [
    SeenAgents,
    AgentRoutines,
  ]),
  ...bindQueryHandler(ReadNotebookQuery, ReadNotebookHandler, [
    SeenAgents,
    NOTEBOOK_REPOSITORY,
  ]),
  ...bindQueryHandler(
    ListNotebookRevisionsQuery,
    ListNotebookRevisionsHandler,
    [SeenAgents, NOTEBOOK_REPOSITORY],
  ),
  ...bindQueryHandler(ReadNotebookRevisionQuery, ReadNotebookRevisionHandler, [
    SeenAgents,
    NOTEBOOK_REPOSITORY,
  ]),
  ...bindQueryHandler(ListRoutinesQuery, ListRoutinesHandler, [
    SeenAgents,
    ROUTINES,
  ]),
  ...bindQueryHandler(ListWakeUpsQuery, ListWakeUpsHandler, [
    SeenAgents,
    WAKE_UP_REPOSITORY,
  ]),
  ...bindQueryHandler(ReadAgentSpendingQuery, ReadAgentSpendingHandler, [
    SeenAgents,
    AGENT_SPEND_REPOSITORY,
    CLOCK,
  ]),
];

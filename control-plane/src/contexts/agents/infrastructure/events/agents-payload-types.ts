import { AgentAdopted } from '@agents/domain/events/agent-adopted.event';
import { AgentChanged } from '@agents/domain/events/agent-changed.event';
import { AgentCreated } from '@agents/domain/events/agent-created.event';
import { AgentDeleted } from '@agents/domain/events/agent-deleted.event';
import { AgentResumed } from '@agents/domain/events/agent-resumed.event';
import { CeilingLifted } from '@agents/domain/events/ceiling-lifted.event';
import { CeilingReached } from '@agents/domain/events/ceiling-reached.event';
import { ChargeSettled } from '@agents/domain/events/charge-settled.event';
import { NotebookRevised } from '@agents/domain/events/notebook-revised.event';
import { RestBegan } from '@agents/domain/events/rest-began.event';
import { RestEnded } from '@agents/domain/events/rest-ended.event';
import { RoutineCameDue } from '@agents/domain/events/routine-came-due.event';
import { RoutineCancelled } from '@agents/domain/events/routine-cancelled.event';
import { RoutineChanged } from '@agents/domain/events/routine-changed.event';
import { RoutineIdle } from '@agents/domain/events/routine-idle.event';
import { RoutinePaused } from '@agents/domain/events/routine-paused.event';
import { WakeUpAdmitted } from '@agents/domain/events/wake-up-admitted.event';
import { WakeUpCancelled } from '@agents/domain/events/wake-up-cancelled.event';
import { WakeUpEnded } from '@agents/domain/events/wake-up-ended.event';
import { WakeUpLapsed } from '@agents/domain/events/wake-up-lapsed.event';
import { WakeUpRefused } from '@agents/domain/events/wake-up-refused.event';
import { WakeUpRequested } from '@agents/domain/events/wake-up-requested.event';
import { AgentKey } from '@agents/domain/value-objects/agent-key.vo';
import { AgentLook } from '@agents/domain/value-objects/agent-look.vo';
import { AgentName } from '@agents/domain/value-objects/agent-name.vo';
import { AgentPrompt } from '@agents/domain/value-objects/agent-prompt.vo';
import { AgentRole } from '@agents/domain/value-objects/agent-role.vo';
import { AgentRoster } from '@agents/domain/value-objects/agent-roster.vo';
import { EndedTurn } from '@agents/domain/value-objects/ended-turn.vo';
import { MonthlyCeiling } from '@agents/domain/value-objects/monthly-ceiling.vo';
import { NotebookAuthor } from '@agents/domain/value-objects/notebook-author.vo';
import { NotebookBody } from '@agents/domain/value-objects/notebook-body.vo';
import { RoutineAuthor } from '@agents/domain/value-objects/routine-author.vo';
import { RoutineDefinition } from '@agents/domain/value-objects/routine-definition.vo';
import { RoutineId } from '@agents/domain/value-objects/routine-id.vo';
import { RoutinePlans } from '@agents/domain/value-objects/routine-plans.vo';
import { RoutineSchedule } from '@agents/domain/value-objects/routine-schedule.vo';
import { RoutineTask } from '@agents/domain/value-objects/routine-task.vo';
import { RoutineTrigger } from '@agents/domain/value-objects/routine-trigger.vo';
import { RunPrice } from '@agents/domain/value-objects/run-price.vo';
import { SpendingMonth } from '@agents/domain/value-objects/spending-month.vo';
import { TaskPolicy } from '@agents/domain/value-objects/task-policy.vo';
import { ToolGrant } from '@agents/domain/value-objects/tool-grant.vo';
import { WakeUpCause } from '@agents/domain/value-objects/wake-up-cause.vo';
import { WakeUpId } from '@agents/domain/value-objects/wake-up-id.vo';
import { WakeUpPlace } from '@agents/domain/value-objects/wake-up-place.vo';

export const AGENTS_PAYLOAD_TYPES = [
  AgentAdopted,
  AgentChanged,
  AgentCreated,
  AgentDeleted,
  AgentResumed,
  CeilingLifted,
  CeilingReached,
  RestBegan,
  RestEnded,
  ChargeSettled,
  NotebookRevised,
  RoutineCameDue,
  RoutineCancelled,
  RoutineChanged,
  RoutineIdle,
  RoutinePaused,
  WakeUpAdmitted,
  WakeUpCancelled,
  WakeUpEnded,
  WakeUpLapsed,
  WakeUpRefused,
  WakeUpRequested,
  AgentKey,
  AgentLook,
  AgentName,
  AgentPrompt,
  AgentRole,
  AgentRoster,
  EndedTurn,
  MonthlyCeiling,
  NotebookAuthor,
  NotebookBody,
  RoutineAuthor,
  RoutineDefinition,
  RoutineId,
  RoutinePlans,
  RoutineSchedule,
  RoutineTask,
  RoutineTrigger,
  RunPrice,
  SpendingMonth,
  TaskPolicy,
  ToolGrant,
  WakeUpCause,
  WakeUpId,
  WakeUpPlace,
] as const;

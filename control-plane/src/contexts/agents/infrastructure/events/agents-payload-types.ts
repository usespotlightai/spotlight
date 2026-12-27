import { AgentAdopted } from '@agents/domain/events/agent-adopted.event';
import { AgentChanged } from '@agents/domain/events/agent-changed.event';
import { AgentCreated } from '@agents/domain/events/agent-created.event';
import { AgentDeleted } from '@agents/domain/events/agent-deleted.event';
import { AgentKey } from '@agents/domain/value-objects/agent-key.vo';
import { AgentLook } from '@agents/domain/value-objects/agent-look.vo';
import { AgentName } from '@agents/domain/value-objects/agent-name.vo';
import { AgentPrompt } from '@agents/domain/value-objects/agent-prompt.vo';
import { AgentRole } from '@agents/domain/value-objects/agent-role.vo';
import { AgentRoster } from '@agents/domain/value-objects/agent-roster.vo';
import { MonthlyCeiling } from '@agents/domain/value-objects/monthly-ceiling.vo';
import { RoutineDefinition } from '@agents/domain/value-objects/routine-definition.vo';
import { RoutineTrigger } from '@agents/domain/value-objects/routine-trigger.vo';
import { TaskPolicy } from '@agents/domain/value-objects/task-policy.vo';
import { ToolGrant } from '@agents/domain/value-objects/tool-grant.vo';

export const AGENTS_PAYLOAD_TYPES = [
  AgentCreated,
  AgentChanged,
  AgentAdopted,
  AgentDeleted,
  AgentKey,
  AgentLook,
  AgentName,
  AgentPrompt,
  AgentRole,
  AgentRoster,
  MonthlyCeiling,
  RoutineDefinition,
  RoutineTrigger,
  TaskPolicy,
  ToolGrant,
] as const;

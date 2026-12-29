import type { WokenAgent } from '@agents/domain/events/wake-up-requested.event';
import type { RoutineCalendar } from '@agents/domain/services/routine-calendar';
import {
  type CauseKind,
  WakeUpCause,
} from '@agents/domain/value-objects/wake-up-cause.vo';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const JUNO: WokenAgent = {
  id: AgentId.of('agent_1'),
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
};

export const NOON = new Date('2027-01-04T12:00:00.000Z');

const MINUTE = 60_000;

export const minutesAfter = (minutes: number, from: Date = NOON): Date =>
  new Date(from.getTime() + minutes * MINUTE);

/** Every schedule comes due each full minute, except those that say otherwise. */
export const EVERY_MINUTE: RoutineCalendar = {
  nextAfter: (cron, _timezone, from) => {
    if (cron === 'soon') {
      throw new Error('not a cron expression');
    }

    return new Date((Math.floor(from.getTime() / MINUTE) + 1) * MINUTE);
  },
};

export const causeOf = (
  key: string,
  kind: CauseKind = 'task-ended',
): WakeUpCause =>
  WakeUpCause.of({ kind, key, subject: `Task ${key}`, instruction: null });

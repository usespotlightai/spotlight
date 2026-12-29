import { WakeUpPlaceMapper } from '@agents/application/mappers/wake-up-place.mapper';
import type { RoutineView } from '@agents/application/ports/routines.port';
import type { Routine } from '@agents/domain/aggregates/routine.aggregate';

const scheduleOf = (routine: Routine): RoutineView['schedule'] => {
  const { value } = routine.schedule;

  switch (value.kind) {
    case 'once':
      return { at: new Date(value.at) };
    case 'schedule':
      return { cron: value.cron };
    case 'event':
      return { on: value.event, match: value.match };
  }
};

export const RoutineMapper = {
  toView(routine: Routine): RoutineView {
    return {
      id: routine.id.value,
      agentId: routine.agent.id.value,
      title: routine.task.title,
      instruction: routine.task.instruction,
      schedule: scheduleOf(routine),
      timezone: routine.schedule.timezone,
      place: WakeUpPlaceMapper.toRoutineView(routine.place),
      state: routine.state,
      by: { kind: routine.by.kind, id: routine.by.id },
      definedIn: routine.isDeclared ? 'terraform' : 'app',
      nextDueAt: routine.nextDueAt,
    };
  },
};

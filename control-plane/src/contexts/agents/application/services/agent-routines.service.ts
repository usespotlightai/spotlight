import { RoutineMapper } from '@agents/application/mappers/routine.mapper';
import { WakeUpPlaceMapper } from '@agents/application/mappers/wake-up-place.mapper';
import type {
  PlannedRoutine,
  RoutineActor,
  RoutineChange,
  RoutineSchedule as WrittenSchedule,
  RoutinesPort,
  RoutineView,
} from '@agents/application/ports/routines.port';
import { Routine } from '@agents/domain/aggregates/routine.aggregate';
import { InvalidRoutineError } from '@agents/domain/exceptions/invalid-routine.error';
import { TooManyRoutinesError } from '@agents/domain/exceptions/too-many-routines.error';
import type { AgentRepository } from '@agents/domain/repositories/agent.repository';
import type { RoutineRepository } from '@agents/domain/repositories/routine.repository';
import type { RoutineCalendar } from '@agents/domain/services/routine-calendar';
import { RoutineAuthor } from '@agents/domain/value-objects/routine-author.vo';
import { RoutineId } from '@agents/domain/value-objects/routine-id.vo';
import { RoutineSchedule } from '@agents/domain/value-objects/routine-schedule.vo';
import { RoutineTask } from '@agents/domain/value-objects/routine-task.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

const MOST = 50;

const authorOf = (by: RoutineActor): RoutineAuthor =>
  by.kind === 'agent'
    ? RoutineAuthor.of({ kind: 'agent', id: by.runId.value })
    : RoutineAuthor.of({ kind: 'person', id: by.userId.value });

export class AgentRoutines implements RoutinesPort {
  constructor(
    private readonly agents: AgentRepository,
    private readonly routines: RoutineRepository,
    private readonly calendar: RoutineCalendar,
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort,
  ) {}

  async ofAgent(
    agentId: AgentId,
    viewer: UserId | null,
  ): Promise<readonly RoutineView[]> {
    return (await this.routines.ofAgent(agentId))
      .filter((each) => each.place.isSeenBy(viewer))
      .map((each) => RoutineMapper.toView(each));
  }

  async plan(planned: PlannedRoutine): Promise<RoutineView> {
    const agent = await this.agents.withId(planned.agentId);

    if (!agent) {
      throw new InvalidRoutineError('This agent is gone.');
    }

    if ((await this.routines.ofAgent(agent.id)).length >= MOST) {
      throw new TooManyRoutinesError(MOST);
    }

    const routine = Routine.plan({
      id: RoutineId.of(this.ids.generate()),
      agent: {
        id: agent.id,
        workspaceId: agent.workspaceId,
        teamId: agent.teamId,
      },
      by: authorOf(planned.by),
      task: RoutineTask.of(planned),
      schedule: this.scheduleOf(planned.schedule, planned.timezone),
      place: WakeUpPlaceMapper.toPlace(planned.place),
      at: this.clock.now(),
      calendar: this.calendar,
    });

    await this.routines.save(routine);

    return RoutineMapper.toView(routine);
  }

  async change(change: RoutineChange): Promise<RoutineView | null> {
    const routine = await this.found(change);

    if (!routine) {
      return null;
    }

    const changed = routine.change(
      {
        ...((change.title ?? change.instruction) !== undefined && {
          task: RoutineTask.of({
            title: change.title ?? routine.task.title,
            instruction: change.instruction ?? routine.task.instruction,
          }),
        }),
        ...((change.schedule ?? change.timezone) !== undefined && {
          schedule: this.rescheduled(routine, change),
        }),
      },
      this.clock.now(),
      this.calendar,
    );

    await this.routines.save(changed);

    return RoutineMapper.toView(changed);
  }

  async resume(agentId: AgentId, routineId: string): Promise<boolean> {
    const routine = await this.found({ agentId, routineId });

    if (!routine) {
      return false;
    }

    const resumed = routine.resume(this.clock.now(), this.calendar);

    if (resumed !== routine) {
      await this.routines.save(resumed);
    }

    return true;
  }

  async cancel(cancelled: {
    agentId: AgentId;
    routineId: string;
    by: RoutineActor;
  }): Promise<boolean> {
    const routine = await this.found(cancelled);

    if (!routine) {
      return false;
    }

    await this.routines.save(
      routine.cancel(authorOf(cancelled.by), this.clock.now()),
    );

    return true;
  }

  /** Null when the agent has no such routine. */
  private async found({
    agentId,
    routineId,
  }: {
    agentId: AgentId;
    routineId: string;
  }): Promise<Routine | null> {
    const routine = await this.routines.withId(RoutineId.of(routineId));

    return routine?.agent.id.equals(agentId) && routine.state !== 'finished'
      ? routine
      : null;
  }

  private rescheduled(
    { schedule: { value, timezone } }: Routine,
    change: RoutineChange,
  ): RoutineSchedule {
    const written =
      change.schedule ??
      (value.kind === 'once'
        ? { at: new Date(value.at) }
        : { cron: value.kind === 'schedule' ? value.cron : '' });

    return this.scheduleOf(written, change.timezone ?? timezone);
  }

  private scheduleOf(
    written: WrittenSchedule,
    timezone: string | null,
  ): RoutineSchedule {
    return 'at' in written
      ? RoutineSchedule.once(
          written.at,
          timezone,
          this.calendar,
          this.clock.now(),
        )
      : RoutineSchedule.repeating(written.cron, timezone, this.calendar);
  }
}

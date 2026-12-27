import type { WrittenRoutineChanges } from '@agents/application/commands/change-routine.command';
import type { RoutineSchedule } from '@agents/application/ports/routines.port';
import { inputOf } from '@agents/presentation/http/mappers/agent-input';
import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';

interface WrittenRoutine {
  readonly title: string;
  readonly instruction: string;
  readonly schedule: RoutineSchedule;
  readonly timezone: string | null;
}

const timing = {
  at: z.iso.datetime({ offset: true }).optional(),
  cron: z.string().optional(),
  timezone: z.string().optional(),
};

const planned = z.object({
  title: z.string(),
  instruction: z.string(),
  ...timing,
});

const changes = z.object({
  title: z.string().optional(),
  instruction: z.string().optional(),
  ...timing,
});

const scheduleOf = ({
  at,
  cron,
}: {
  at?: string | undefined;
  cron?: string | undefined;
}): RoutineSchedule | undefined => {
  if (at !== undefined && cron !== undefined) {
    throw new BadRequestException('Please send either at or cron, not both.');
  }

  if (at !== undefined) {
    return { at: new Date(at) };
  }

  return cron === undefined ? undefined : { cron };
};

export const plannedRoutineInput = (body: unknown): WrittenRoutine => {
  const { title, instruction, timezone, ...written } = inputOf(planned, body);
  const schedule = scheduleOf(written);

  if (!schedule) {
    throw new BadRequestException('Please send at or cron.');
  }

  return { title, instruction, timezone: timezone ?? null, schedule };
};

export const routineChangesInput = (body: unknown): WrittenRoutineChanges => {
  const { title, instruction, timezone, ...written } = inputOf(changes, body);

  return { title, instruction, timezone, schedule: scheduleOf(written) };
};

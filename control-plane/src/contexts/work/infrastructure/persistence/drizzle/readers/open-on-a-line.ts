import { task } from '@work/infrastructure/persistence/drizzle/schemas/task.schema';
import { workStation } from '@work/infrastructure/persistence/drizzle/schemas/work-station.schema';
import { and, eq, isNull, ne } from 'drizzle-orm';

// The tasks that an agent of the team can read as open. Joins the station of the task.
export const isOpenOnALine = and(
  ne(workStation.kind, 'completed'),
  isNull(task.finishedAt),
  eq(task.isSetup, false),
);

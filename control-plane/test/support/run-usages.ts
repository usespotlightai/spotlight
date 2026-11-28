import * as schema from './schema';

type RunUsageRow = typeof schema.runUsage.$inferInsert;

export const measuredUsageRow = (
  row: Pick<RunUsageRow, 'runId' | 'attempt'> & Partial<RunUsageRow>,
): RunUsageRow => ({
  steps: 0,
  errors: 0,
  changedLines: 0,
  tools: { servers: [], skills: [] },
  ...row,
});

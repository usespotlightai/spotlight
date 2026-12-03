const DAY_MS = 24 * 60 * 60 * 1000;

export const TOOL_USE_RETENTION_MS = 7 * DAY_MS;

export const toolUsesKeptSince = (now: Date): Date =>
  new Date(now.getTime() - TOOL_USE_RETENTION_MS);

export const toolsUsedBy = (run: {
  readonly orderedAt: Date;
  readonly tools: readonly string[];
  readonly used: readonly string[];
  readonly now: Date;
}): readonly string[] | null =>
  run.orderedAt.getTime() < toolUsesKeptSince(run.now).getTime()
    ? null
    : run.tools.filter((each) => run.used.includes(each));

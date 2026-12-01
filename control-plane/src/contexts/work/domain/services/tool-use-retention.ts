const DAY_MS = 24 * 60 * 60 * 1000;

/** How long Spotlight keeps each recorded tool use before it purges it. */
export const TOOL_USE_RETENTION_MS = 7 * DAY_MS;

/** The tool uses recorded before this time can be purged. */
export const toolUsesKeptSince = (now: Date): Date =>
  new Date(now.getTime() - TOOL_USE_RETENTION_MS);

/**
 * The configured tools that a run used, or null when some of its tool uses can be purged.
 * A run records its tool uses only after it is ordered, so all of them are kept while its order time is in retention.
 */
export const toolsUsedBy = (run: {
  readonly orderedAt: Date;
  readonly tools: readonly string[];
  readonly used: readonly string[];
  readonly now: Date;
}): readonly string[] | null =>
  run.orderedAt.getTime() < toolUsesKeptSince(run.now).getTime()
    ? null
    : run.tools.filter((each) => run.used.includes(each));

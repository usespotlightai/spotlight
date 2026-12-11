// A push GitHub took on a branch: its place in GitHub's order of pushes, the commit it left the branch at, and when.
export interface BranchPush {
  readonly id: number;
  readonly after: string;
  readonly at: Date;
}

// Where a head stood against its base branch, by the order GitHub took the pushes in.
export interface HeadAgainstBase {
  readonly head: string;
  // The base's tip as of the push that left the branch at the head.
  readonly baseTip: string;
  // The base's tip by the branch's next push or `until`, whichever came first.
  readonly baseThen: string;
}

const latest = (pushes: readonly BranchPush[]): BranchPush | null =>
  pushes.reduce<BranchPush | null>(
    (found, each) => (!found || each.id > found.id ? each : found),
    null,
  );

export const headsAgainstBase = (
  heads: readonly string[],
  branch: readonly BranchPush[],
  base: readonly BranchPush[],
  until: Date,
): readonly HeadAgainstBase[] =>
  heads.flatMap((head) => {
    const pushed = latest(branch.filter((each) => each.after === head));
    const tip = pushed && latest(base.filter((each) => each.id < pushed.id));

    if (!pushed || !tip) {
      return [];
    }

    const next = branch
      .filter((each) => each.id > pushed.id)
      .reduce((least, each) => Math.min(least, each.id), Infinity);
    const then = latest(
      base.filter(
        (each) =>
          each.id > pushed.id &&
          each.id < next &&
          each.at.getTime() <= until.getTime(),
      ),
    );

    return [{ head, baseTip: tip.after, baseThen: then?.after ?? tip.after }];
  });

// The base's tip when a run started, by the pushes GitHub listed: null when they do not reach back that far, or the run's start is unknown.
export const baseTipAt = (
  base: readonly BranchPush[],
  at: Date | null,
): string | null =>
  at === null
    ? null
    : (latest(base.filter((each) => each.at.getTime() <= at.getTime()))
        ?.after ?? null);

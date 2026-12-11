// A push GitHub took on a branch: its place in GitHub's order of pushes, and the commit it left the branch at.
export interface BranchPush {
  readonly id: number;
  readonly after: string;
}

// Where a head stood against its base branch, by the order GitHub took the pushes in, not by any clock.
export interface HeadAgainstBase {
  readonly head: string;
  // The base branch's tip as of the push that left the branch at the head.
  readonly baseTip: string;
  // Whether the base took a push after that one and before the branch's next.
  readonly baseMovedSince: boolean;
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

    return [
      {
        head,
        baseTip: tip.after,
        baseMovedSince: base.some(
          (each) => each.id > pushed.id && each.id < next,
        ),
      },
    ];
  });

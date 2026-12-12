// A push GitHub took on a branch: its place in GitHub's order of pushes, the commit it left the branch at, and when.
export interface BranchPush {
  readonly id: number;
  readonly after: string;
  readonly at: Date;
}

// When a head was sent back, in a form that holds however Spotlight's clock stands against GitHub's: a time GitHub stamped, or how long after its run started by Spotlight's own clock. The latter is read from the head's push on GitHub's clock, which came after the run started, so it may reach a little past the send-back but never falls short of it.
export type SentBack =
  | { readonly onGitHub: Date }
  | { readonly afterRunStartMs: number | null };

// Where a head stood against its base branch, by the order GitHub took the pushes in.
export interface HeadAgainstBase {
  readonly head: string;
  // The base's tip as of the push that left the branch at the head.
  readonly baseTip: string;
  // The base's tip by the branch's next push or the send-back, whichever came first.
  readonly baseThen: string;
}

const latest = (pushes: readonly BranchPush[]): BranchPush | null =>
  pushes.reduce<BranchPush | null>(
    (found, each) => (!found || each.id > found.id ? each : found),
    null,
  );

// The latest time on GitHub's clock a base push may have and still come before the send-back; null when nothing bounds it but the branch's next push.
const boundOf = (pushed: BranchPush, sentBack: SentBack): number | null => {
  if ('onGitHub' in sentBack) {
    return sentBack.onGitHub.getTime();
  }

  return sentBack.afterRunStartMs === null
    ? null
    : pushed.at.getTime() + Math.max(0, sentBack.afterRunStartMs);
};

export const headsAgainstBase = (
  heads: readonly string[],
  branch: readonly BranchPush[],
  base: readonly BranchPush[],
  sentBack: SentBack,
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
    const bound = boundOf(pushed, sentBack);
    const then = latest(
      base.filter(
        (each) =>
          each.id > pushed.id &&
          each.id < next &&
          (bound === null || each.at.getTime() <= bound),
      ),
    );

    return [{ head, baseTip: tip.after, baseThen: then?.after ?? tip.after }];
  });

// What GitHub compared of a head against its base: the files the head changed from the base commit it was built on, and those the base changed after the head was pushed.
export interface HeadChanges {
  readonly changed: readonly string[];
  readonly baseChangedAfterPush: readonly string[];
}

// The base took work under the head: after the head was pushed, it changed a file the head changed. Work the base held before the push is the head's to have taken, so it never counts.
export const baseMovedUnder = (head: HeadChanges): boolean =>
  head.baseChangedAfterPush.some((file) => head.changed.includes(file));

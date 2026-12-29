const settled = <T>(found: T | null | undefined | false): found is T =>
  Boolean(found);

export const eventually = async <T>(
  check: () => Promise<T | null | undefined | false>,
  within = 15_000,
): Promise<T> => {
  const deadline = Date.now() + within;

  for (;;) {
    const found = await check();

    if (settled(found)) {
      return found;
    }

    if (Date.now() > deadline) {
      throw new Error('it never happened');
    }

    await new Promise((resolve) => setTimeout(resolve, 200));
  }
};

interface Patience {
  // How long the wait lasts while nothing changes.
  readonly still: number;
  // How long it lasts in all, however much changes.
  readonly atMost: number;
}

// Whether to wait on for what is still open: slow work that moves is given its time, and work that hangs is not.
// While nothing moves, a try that is planned for later is waited for too, unless it comes after the wait has ended.
export const patienceOf = ({
  still,
  atMost,
}: Patience): ((open: unknown, planned?: readonly Date[]) => boolean) => {
  const startedAt = Date.now();
  let changedAt = startedAt;
  let before: string | null = null;
  let nextTryAt = Infinity;

  return (open, planned = []) => {
    const seen = JSON.stringify(open);
    const now = Date.now();

    if (seen !== before) {
      before = seen;
      changedAt = now;
      nextTryAt = Math.min(
        ...planned.map((at) => at.getTime()).filter((at) => at > now),
      );
    }

    const quietSince =
      nextTryAt < startedAt + atMost
        ? Math.max(changedAt, nextTryAt)
        : changedAt;

    return now - quietSince < still && now - startedAt < atMost;
  };
};

const PAUSE_MS = 50;

const settled = <T>(found: T | null | undefined | false): found is T =>
  Boolean(found);

export const eventually = async <T>(
  check: () => Promise<T | null | undefined | false>,
  within = 15_000,
  // Only a check that itself moves something on with each look, such as the clock, needs a pause of its own.
  pause = PAUSE_MS,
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

    await new Promise((resolve) => setTimeout(resolve, pause));
  }
};

interface Patience {
  // How long the wait lasts while nothing changes.
  readonly still: number;
  // How long it lasts in all, however much changes.
  readonly atMost: number;
}

// Whether to wait on for what is still open: slow work that moves is given its time, and work that hangs is not.
export const patienceOf = ({
  still,
  atMost,
}: Patience): ((open: unknown) => boolean) => {
  const startedAt = Date.now();
  let changedAt = startedAt;
  let before: string | null = null;

  return (open) => {
    const seen = JSON.stringify(open);
    const now = Date.now();

    if (seen !== before) {
      before = seen;
      changedAt = now;
    }

    return now - changedAt < still && now - startedAt < atMost;
  };
};

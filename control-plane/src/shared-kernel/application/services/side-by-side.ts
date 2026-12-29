export interface Places {
  readonly inAll: number;
  // How many of them one group may hold, so that it leaves some to the others however much it brings.
  readonly each: number;
}

/**
 * Works through the items some at a time. One that throws ends it: those begun are waited for, no other is begun, and the first error is thrown.
 */
export const sideBySide = async <Item>(
  items: readonly Item[],
  groupOf: (item: Item) => string,
  places: Places,
  work: (item: Item) => Promise<void>,
): Promise<void> => {
  const waiting = [...items];
  const held = new Map<string, number>();
  const thrown: unknown[] = [];

  const next = (): Item | undefined => {
    const at = waiting.findIndex(
      (each) => (held.get(groupOf(each)) ?? 0) < places.each,
    );

    return at === -1 || thrown.length > 0
      ? undefined
      : waiting.splice(at, 1)[0];
  };

  // One that finds no item stops for good: what still waits is of groups that hold all they may, and they go on with it themselves.
  const place = async (): Promise<void> => {
    for (let item = next(); item !== undefined; item = next()) {
      const group = groupOf(item);

      held.set(group, (held.get(group) ?? 0) + 1);

      try {
        await work(item);
      } catch (error) {
        thrown.push(error);
      }

      held.set(group, (held.get(group) ?? 1) - 1);
    }
  };

  await Promise.all(Array.from({ length: places.inAll }, place));

  if (thrown.length > 0) {
    throw thrown[0];
  }
};

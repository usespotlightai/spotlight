// Small pieces that the oracles share: reading a trace, and listing every history of a small space.
interface Observation {
  readonly checkpoint: string;
  readonly value: unknown;
}

export const seen = (
  observations: readonly Observation[],
  checkpoint: string,
): unknown =>
  observations.find((each) => each.checkpoint === checkpoint)?.value;

// A trace in which one observation says something else.
export const saying =
  (checkpoint: string, value: unknown) =>
  (trace: readonly Observation[]): readonly Observation[] =>
    trace.map((each) =>
      each.checkpoint === checkpoint ? { checkpoint, value } : each,
    );

// Every order of every choice of the items.
export const orders = <T>(items: readonly T[]): (readonly T[])[] => [
  [],
  ...items.flatMap((item) =>
    orders(items.filter((each) => each !== item)).map((rest) => [
      item,
      ...rest,
    ]),
  ),
];

// Every sequence of the items, up to that many.
export const sequences = <T>(
  items: readonly T[],
  most: number,
): (readonly T[])[] =>
  most === 0
    ? [[]]
    : [
        [],
        ...items.flatMap((item) =>
          sequences(items, most - 1).map((rest) => [item, ...rest]),
        ),
      ];

export type Observe = (checkpoint: string, value: unknown) => void;

// A failure is something the driver saw, not one of the oracle: the check compares it with none.
export const noting =
  <History>(
    driver: (history: History, observe: Observe) => void | Promise<void>,
  ) =>
  async (history: History, observe: Observe): Promise<void> => {
    let error: string | null = null;

    try {
      await driver(history, observe);
    } catch (thrown) {
      error = String(thrown);
    }

    observe('error', error);
  };

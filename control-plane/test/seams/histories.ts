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

// Every sequence of up to three steps, and those of four in which each of the first three changes what the model says.
export const upToFourSteps = <Step, State>(
  steps: readonly Step[],
  begun: State,
  after: (state: State, step: Step) => State,
): (readonly Step[])[] => {
  const changing = (from: State, most: number): (readonly Step[])[] =>
    most === 0
      ? [[]]
      : steps.flatMap((step) => {
          const to = after(from, step);

          return JSON.stringify(to) === JSON.stringify(from)
            ? []
            : changing(to, most - 1).map((rest) => [step, ...rest]);
        });

  return [
    ...sequences(steps, 3),
    ...changing(begun, 3).flatMap((first) =>
      steps.map((last) => [...first, last]),
    ),
  ];
};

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

// A shortest walk to every state that a law tells apart. An oracle adds each step to each walk, so it tries every step
// in every state, not only the first few steps in every order.
interface Walk<State, Step> {
  readonly steps: readonly Step[];
  readonly state: State;
}

export const walksFrom = <State, Step>(input: {
  start: State;
  steps: readonly Step[];
  // The state after the step, or null when nothing can follow it.
  after: (state: State, step: Step) => State | null;
  // Two states with the same facts lead to the same ones. They must be limited in number, or the walks never end.
  facts: (state: State) => unknown;
  // Of the states that a law cares for alike, one is enough to end in, though the walks go through all.
  apart: (state: State) => unknown;
}): readonly Walk<State, Step>[] => {
  const { start, steps, after, facts, apart } = input;
  const known = new Set([JSON.stringify(facts(start))]);
  const walks: Walk<State, Step>[] = [{ steps: [], state: start }];

  // The list grows while it is read, until no step leads to a state that is new.
  for (const walk of walks) {
    for (const step of steps) {
      const state = after(walk.state, step);

      if (state !== null) {
        const like = JSON.stringify(facts(state));

        if (!known.has(like)) {
          known.add(like);
          walks.push({ steps: [...walk.steps, step], state });
        }
      }
    }
  }

  const first = new Map<string, Walk<State, Step>>();

  for (const walk of walks) {
    const like = JSON.stringify(apart(walk.state));

    first.set(like, first.get(like) ?? walk);
  }

  return [...first.values()];
};

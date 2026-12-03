import type { DomainError } from '@shared-kernel/domain/exceptions/domain-error';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { MalformedLifecycleError } from '@shared-kernel/domain/exceptions/malformed-lifecycle.error';

interface Transition<S extends string> {
  readonly from: readonly S[];
  readonly to: S;
}

export interface LifecycleDefinition<S extends string, E extends string> {
  readonly name: string;
  readonly states: readonly S[];
  readonly initial: readonly S[];
  readonly transitions: { readonly [K in E]: Transition<S> };
}

export type StateOf<
  S extends string,
  Data extends { readonly [K in S]: object },
> = { readonly [K in S]: { readonly kind: K } & Readonly<Data[K]> }[S];

export interface Refusal<S extends string, E extends string> {
  readonly lifecycle: string;
  readonly event: E;
  readonly from: S;
  readonly allowed: readonly S[];
}

export type Transitions<S extends string, E extends string> = {
  readonly [K in E]: Transition<S>;
};

export type EventOf<L extends { readonly transitions: object }> =
  keyof L['transitions'] & string;

export interface Lifecycle<
  S extends string,
  E extends string,
  T extends Transitions<S, E> = Transitions<S, E>,
> extends LifecycleDefinition<S, E> {
  readonly transitions: T;
  readonly terminal: readonly S[];
  can(event: E, from: S): boolean;
  next<K extends E>(
    event: K,
    from: S,
    refuse?: (refusal: Refusal<S, E>) => DomainError,
  ): T[K]['to'];
  arrived(event: E, to: S, status: S): void;
  isTerminal(state: S): boolean;
  eventsFrom(state: S): readonly E[];
}

const entriesOf = <S extends string, E extends string>(transitions: {
  readonly [K in E]: Transition<S>;
}): readonly (readonly [E, Transition<S>])[] => {
  const isEvent = (key: string): key is E => key in transitions;

  return Object.keys(transitions)
    .filter(isEvent)
    .map((event) => [event, transitions[event]] as const);
};

const problemsOf = <S extends string, E extends string>(
  definition: LifecycleDefinition<S, E>,
): readonly string[] => {
  const known = new Set<string>(definition.states);
  const problems: string[] = [];

  if (known.size !== definition.states.length) {
    problems.push('names a state twice');
  }

  if (definition.initial.length === 0) {
    problems.push('has no initial state');
  }

  for (const state of definition.initial) {
    if (!known.has(state)) {
      problems.push(`starts in unknown state ${state}`);
    }
  }

  for (const [event, transition] of entriesOf(definition.transitions)) {
    if (transition.from.length === 0) {
      problems.push(`has event ${event} that no state can take`);
    }

    for (const state of [...transition.from, transition.to]) {
      if (!known.has(state)) {
        problems.push(`has event ${event} with unknown state ${state}`);
      }
    }
  }

  const reached = new Set<string>(definition.initial);
  let grew = true;

  while (grew) {
    grew = false;

    for (const [, transition] of entriesOf(definition.transitions)) {
      if (
        !reached.has(transition.to) &&
        transition.from.some((state) => reached.has(state))
      ) {
        reached.add(transition.to);
        grew = true;
      }
    }
  }

  for (const state of definition.states) {
    if (!reached.has(state)) {
      problems.push(`cannot reach state ${state}`);
    }
  }

  return problems;
};

export const lifecycle = <
  S extends string,
  const T extends Transitions<S, string>,
>(
  definition: LifecycleDefinition<S, keyof T & string> & {
    readonly transitions: T;
  },
  refuse: (refusal: Refusal<S, keyof T & string>) => DomainError,
): Lifecycle<S, keyof T & string, T> => {
  type E = keyof T & string;

  const problems = problemsOf(definition);

  if (problems.length > 0) {
    throw new MalformedLifecycleError(definition.name, problems.join('; '));
  }

  const entries = entriesOf(definition.transitions);
  const terminal = definition.states.filter(
    (state) =>
      !entries.some(
        ([, transition]) =>
          transition.to !== state && transition.from.includes(state),
      ),
  );

  const can = (event: E, from: S): boolean =>
    definition.transitions[event].from.includes(from);

  return Object.freeze({
    ...definition,
    terminal,
    can,
    next: <K extends E>(event: K, from: S, refuseHere = refuse): T[K]['to'] => {
      if (!can(event, from)) {
        throw refuseHere({
          lifecycle: definition.name,
          event,
          from,
          allowed: definition.transitions[event].from,
        });
      }

      return definition.transitions[event].to;
    },
    arrived: (event: E, to: S, status: S): void => {
      if (status !== to) {
        throw new InconsistentStateError(
          definition.name,
          `moved to ${status} when ${event} leads to ${to}`,
        );
      }
    },
    isTerminal: (state: S): boolean => terminal.includes(state),
    eventsFrom: (state: S): readonly E[] =>
      entries
        .filter(([, transition]) => transition.from.includes(state))
        .map(([event]) => event),
  });
};

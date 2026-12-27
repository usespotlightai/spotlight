// What the oracles of the database tests share: running a history once against the database, and judging what it came
// to by several laws. What a race comes to differs from run to run, so a trace holds only whether each law held, and
// what broke it.
import { inspect } from 'node:util';

import {
  type CalibrationHistory,
  differs,
  pass,
  type Verdict,
} from '@tanstack/oracles';

export interface Law<Outcome> {
  readonly law: string;
  readonly holds: (outcome: Outcome) => boolean;
  // A history of the oracle, and what it would have come to if the law were broken there. Without one, the oracle
  // takes one that it generated.
  readonly broken: {
    readonly history?: CalibrationHistory;
    readonly shows: (outcome: Outcome) => Outcome;
  };
}

// What must have happened in a history for a law to say something about it, by name. The oracle counts how many
// histories came to it. A history must come to the same premises each time; for others see `racedPremises`.
export type Premises<Outcome> = Readonly<
  Record<string, (outcome: Outcome) => boolean>
>;

interface RacedPremises<Outcome> {
  readonly counted: <History, Came extends Outcome>(
    cameTo: (history: History) => Promise<Came>,
  ) => (history: History) => Promise<Came>;
  readonly neverMet: () => readonly string[];
}

// Premises that the outcome of a race decides. They differ from run to run, so they are no part of a trace: they are
// counted over the whole file instead.
export const racedPremises = <Outcome,>(
  premises: Premises<Outcome>,
): RacedPremises<Outcome> => {
  const met = new Set<string>();

  return {
    counted: (cameTo) => async (history) => {
      const outcome = await cameTo(history);

      for (const [premise, isMet] of Object.entries(premises)) {
        if (isMet(outcome)) {
          met.add(premise);
        }
      }

      return outcome;
    },
    neverMet: () => Object.keys(premises).filter((each) => !met.has(each)),
  };
};

type Observe = (checkpoint: string, value: unknown) => void;

interface Judged<History> {
  readonly model: () => typeof HELD;
  readonly driver: (history: History, observe: Observe) => Promise<void>;
  readonly check: (
    history: History,
    observations: readonly {
      readonly checkpoint: string;
      readonly value: unknown;
    }[],
    expected: typeof HELD,
  ) => Verdict;
  readonly calibrations: {
    readonly name: string;
    readonly law: string;
    readonly history?: CalibrationHistory;
    readonly driver: (history: History, observe: Observe) => Promise<void>;
  }[];
}

const HELD = 'held';
const MOST_SHOWN = 6_000;

export const judgedBy = <History, Outcome>(
  cameTo: (history: History) => Promise<Outcome>,
  laws: readonly Law<Outcome>[],
  premises: Premises<Outcome> = {},
): Judged<History> => {
  const judging =
    (wrong?: Law<Outcome>) =>
    async (history: History, observe: Observe): Promise<void> => {
      const outcome = await cameTo(history);

      for (const [premise, met] of Object.entries(premises)) {
        if (met(outcome)) {
          observe('reach', premise);
        }
      }

      for (const each of laws) {
        const shown = each === wrong ? each.broken.shows(outcome) : outcome;

        observe(
          each.law,
          each.holds(shown)
            ? HELD
            : inspect(shown, { depth: 6 }).slice(0, MOST_SHOWN),
        );
      }
    };

  return {
    model: () => HELD,
    driver: judging(),
    check: (_history, observations, expected) => {
      for (const { law } of laws) {
        const verdict = differs(
          law,
          law,
          observations.find((each) => each.checkpoint === law)?.value,
          expected,
        );

        if (verdict) {
          return verdict;
        }
      }

      return pass;
    },
    calibrations: laws.map((each) => ({
      name: `not so: ${each.law}`,
      law: each.law,
      ...(each.broken.history && { history: each.broken.history }),
      driver: judging(each),
    })),
  };
};

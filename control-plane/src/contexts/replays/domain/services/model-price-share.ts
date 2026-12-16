import type { StationChange } from '@replays/domain/value-objects/station-changes.vo';

// A share of a live config's run, in whole parts.
export interface RunShare {
  readonly parts: number;
  readonly of: number;
}

export const WHOLE_RUN: RunShare = { parts: 1, of: 1 };

// Anthropic's published API list price of each Claude model family's current model, in US cents per million input tokens; output tokens are priced in the same ratio. Revisit when the list prices change: a share set too low plans more runs than the ceiling funds, and the replay stops at its ceiling.
const FAMILY_PRICES: readonly {
  readonly family: RegExp;
  readonly cents: number;
}[] = [
  { family: /\bopus\b/, cents: 500 },
  { family: /\bsonnet\b/, cents: 300 },
  { family: /\bhaiku\b/, cents: 100 },
];

// A model's list price, in US cents per million input tokens; null for a model not priced here.
export const listPriceOf = (model: string | null): number | null =>
  model === null
    ? null
    : (FAMILY_PRICES.find((each) => each.family.test(model.toLowerCase()))
        ?.cents ?? null);

/**
 * What a run of a candidate costs beside a run of the live config it changed,
 * by the list price of the model it changed to against the one it changed
 * from: only for a model known to be cheaper, else a whole run.
 */
export const runShareOf = (changes: readonly StationChange[]): RunShare => {
  const model = changes.find(
    (each) => each.part === 'model' && each.kind === 'changed',
  );
  const was = listPriceOf(model?.was ?? null);
  const now = listPriceOf(model?.now ?? null);

  return was !== null && now !== null && now < was
    ? { parts: now, of: was }
    : WHOLE_RUN;
};

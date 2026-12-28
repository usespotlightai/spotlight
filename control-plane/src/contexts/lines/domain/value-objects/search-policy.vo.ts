import type { StationKind } from '@lines/domain/entities/station.entity';
import { InvalidSearchIntervalError } from '@lines/domain/exceptions/invalid-search-interval.error';
import {
  InvalidSearchPolicyError,
  type SearchPolicyField,
} from '@lines/domain/exceptions/invalid-search-policy.error';
import { InvalidSpendCeilingError } from '@lines/domain/exceptions/invalid-spend-ceiling.error';
import { SearchInterval } from '@lines/domain/value-objects/search-interval.vo';
import {
  SpendCeiling,
  spendAmountProblem,
} from '@lines/domain/value-objects/spend-ceiling.vo';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { Effort } from '@shared-kernel/domain/value-objects/effort.vo';
import type { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import type { HarnessModel } from '@shared-kernel/domain/value-objects/harness-model.vo';
import {
  isSearchableField,
  SEARCHABLE_FIELDS,
  type SearchableField,
  changeableRunFields,
} from '@shared-kernel/domain/value-objects/searchable-field';

const MAX_SEARCH_ITERATIONS = 10;

const MAX_SEARCH_REPEATS = 5;

const MAX_REQUESTS_PER_DAY = 20;

const MAX_GATE_TASKS = 30;

const MAX_GATE_WAIT_DAYS = 90;

const marginOf = (value: number): number => {
  if (!Number.isFinite(value) || value <= 0 || value > 1) {
    throw new InvalidSearchPolicyError(
      'catastropheMargin',
      'must be above 0 and at most 1',
    );
  }

  return value;
};

export const SEARCH_OBJECTIVES = ['success', 'cost'] as const;

export type SearchObjective = (typeof SEARCH_OBJECTIVES)[number];

const isObjective = (raw: string): raw is SearchObjective =>
  (SEARCH_OBJECTIVES as readonly string[]).includes(raw);

const intervalOf = (field: SearchPolicyField, raw: string): SearchInterval => {
  try {
    return SearchInterval.of(raw);
  } catch (error) {
    if (error instanceof InvalidSearchIntervalError) {
      throw new InvalidSearchPolicyError(field, error.because);
    }
    throw error;
  }
};

const spendOf = (
  field: 'ceiling' | 'monthlyCeiling' | 'canaryMonthlyCeiling',
  amount: number,
  currency: string,
  most?: number | null,
): SpendCeiling => {
  try {
    return SpendCeiling.of(amount, currency, most);
  } catch (error) {
    if (error instanceof InvalidSpendCeilingError) {
      throw new InvalidSearchPolicyError(
        error.field === 'amount' ? field : 'currency',
        error.because,
      );
    }
    throw error;
  }
};

const countOf = (
  field: SearchPolicyField,
  value: number,
  max: number,
): number => {
  if (!Number.isInteger(value) || value < 1 || value > max) {
    throw new InvalidSearchPolicyError(
      field,
      `must be a whole number from 1 to ${max}`,
    );
  }

  return value;
};

const keepOf = (raw: readonly string[]): readonly SearchableField[] => {
  const unknown = raw.find((each) => !isSearchableField(each));

  if (unknown !== undefined) {
    throw new InvalidSearchPolicyError(
      'keep',
      `must list only fields a search may change (${SEARCHABLE_FIELDS.join(', ')}), not ${unknown}`,
    );
  }

  const keep = SEARCHABLE_FIELDS.filter((each) => raw.includes(each));

  if (changeableRunFields(keep).length === 0) {
    throw new InvalidSearchPolicyError(
      'keep',
      'must leave at least one field besides description for the search to change',
    );
  }

  return keep;
};

const sameKeep = (
  one: readonly SearchableField[] | null,
  other: readonly SearchableField[] | null,
): boolean =>
  one === null || other === null
    ? one === other
    : one.length === other.length && one.every((each) => other.includes(each));

const optional = <T, R>(
  value: T | null | undefined,
  made: (value: T) => R,
): R | null => (value === null || value === undefined ? null : made(value));

export interface SearchAgentPrimitives {
  readonly harness: string;
  readonly model: string | null;
  readonly effort: string | null;
}

export class SearchAgent {
  private constructor(
    readonly harness: HarnessId,
    readonly model: HarnessModel | null,
    readonly effort: Effort | null,
  ) {}

  static of(input: {
    harness: HarnessId;
    model?: HarnessModel | null;
    effort?: Effort | null;
  }): SearchAgent {
    return new SearchAgent(
      input.harness,
      input.model ?? null,
      input.effort ?? null,
    );
  }

  toPrimitives(): SearchAgentPrimitives {
    return {
      harness: this.harness.value,
      model: this.model?.value ?? null,
      effort: this.effort?.value ?? null,
    };
  }

  equals(other: SearchAgent): boolean {
    const mine = this.toPrimitives();
    const theirs = other.toPrimitives();

    return (
      mine.harness === theirs.harness &&
      mine.model === theirs.model &&
      mine.effort === theirs.effort
    );
  }
}

export class StationSearchOverride {
  private constructor(
    readonly enabled: boolean | null,
    readonly ceiling: number | null,
    readonly period: SearchInterval | null,
    readonly onAlert: boolean | null,
    readonly cooldown: SearchInterval | null,
    readonly agent: SearchAgent | null,
    readonly iterations: number | null,
    readonly repeats: number | null,
    readonly objective: SearchObjective | null,
    readonly requestsPerDay: number | null,
    // Null takes the line's; an empty list keeps nothing, whatever the line keeps.
    readonly keep: readonly SearchableField[] | null,
  ) {}

  static of(input: {
    enabled?: boolean | null;
    ceiling?: number | null;
    period?: string | null;
    onAlert?: boolean | null;
    cooldown?: string | null;
    agent?: SearchAgent | null;
    iterations?: number | null;
    repeats?: number | null;
    objective?: string | null;
    requestsPerDay?: number | null;
    keep?: readonly string[] | null;
  }): StationSearchOverride {
    const ceiling = optional(input.ceiling, (value) => {
      const problem = spendAmountProblem(value);

      if (nonEmpty(problem)) {
        throw new InvalidSearchPolicyError('ceiling', problem);
      }

      return value;
    });
    const objective = optional(input.objective, (raw) => {
      if (!isObjective(raw)) {
        throw new InvalidSearchPolicyError(
          'objective',
          `must be one of ${SEARCH_OBJECTIVES.join(', ')}`,
        );
      }

      return raw;
    });

    return new StationSearchOverride(
      input.enabled ?? null,
      ceiling,
      optional(input.period, (raw) => intervalOf('period', raw)),
      input.onAlert ?? null,
      optional(input.cooldown, (raw) => intervalOf('cooldown', raw)),
      input.agent ?? null,
      optional(input.iterations, (value) =>
        countOf('iterations', value, MAX_SEARCH_ITERATIONS),
      ),
      optional(input.repeats, (value) =>
        countOf('repeats', value, MAX_SEARCH_REPEATS),
      ),
      objective,
      optional(input.requestsPerDay, (value) =>
        countOf('requestsPerDay', value, MAX_REQUESTS_PER_DAY),
      ),
      optional(input.keep, keepOf),
    );
  }

  equals(other: StationSearchOverride): boolean {
    const same = <T extends { equals(other: T): boolean }>(
      one: T | null,
      another: T | null,
    ): boolean =>
      one === null || another === null ? one === another : one.equals(another);

    return (
      this.enabled === other.enabled &&
      this.ceiling === other.ceiling &&
      same(this.period, other.period) &&
      this.onAlert === other.onAlert &&
      same(this.cooldown, other.cooldown) &&
      same(this.agent, other.agent) &&
      this.iterations === other.iterations &&
      this.repeats === other.repeats &&
      this.objective === other.objective &&
      this.requestsPerDay === other.requestsPerDay &&
      sameKeep(this.keep, other.keep)
    );
  }
}

export interface SearchPolicy {
  readonly enabled: boolean;
  // Null when Spotlight sizes it from the line's live spend.
  readonly monthlyCeiling: SpendCeiling | null;
  // Null when Spotlight sizes it to what the line's canaries need, within the line's search month.
  readonly canaryMonthlyCeiling: SpendCeiling | null;
  readonly ceiling: SpendCeiling;
  // True when neither the station nor the line writes the ceiling: Spotlight sizes each search's from what its plan prices.
  readonly ceilingSized: boolean;
  readonly ceilingOnStation: boolean;
  readonly period: SearchInterval;
  readonly onAlert: boolean;
  readonly cooldown: SearchInterval;
  readonly agent: SearchAgent | null;
  readonly iterations: number | null;
  readonly repeats: number | null;
  readonly objective: SearchObjective | null;
  readonly requestsPerDay: number;
  readonly catastropheMargin: number;
  readonly gateTasks: number;
  readonly gateWaitDays: number;
  // The fields its searches leave as their starting config has them.
  readonly keep: readonly SearchableField[];
}

export interface SearchOverrideProblem {
  readonly field: 'ceiling' | 'cooldown';
  readonly reason: string;
}

export interface LineSearchPrimitives {
  readonly enabled: boolean;
  // Null when Spotlight sizes it from the line's live spend.
  readonly monthlyCeiling: number | null;
  // Null when left out: Spotlight sizes it to what the line's canaries need, within the line's search month.
  readonly canaryMonthlyCeiling: number | null;
  readonly currency: string;
  // Null when left out: Spotlight sizes each search's ceiling from what its plan prices.
  readonly ceiling: number | null;
  readonly period: string;
  readonly onAlert: boolean;
  readonly cooldown: string;
  readonly requestsPerDay: number;
  // The most a searched candidate's success may drop on control tasks before Spotlight declines it.
  readonly catastropheMargin: number;
  // The new tasks the pattern must show on before a pattern search gates its fix on them, and how many days it waits for them.
  readonly gateTasks: number;
  readonly gateWaitDays: number;
  // The fields its searches leave as their starting config has them.
  readonly keep: readonly string[];
}

// The search ceiling a line that leaves it out is checked by, before Spotlight sizes a search's from its plan.
const UNSIZED_SEARCH_CEILING = 10;

const BY_DEFAULT: LineSearchPrimitives = {
  enabled: true,
  monthlyCeiling: null,
  canaryMonthlyCeiling: null,
  currency: 'USD',
  ceiling: null,
  period: '7d',
  onAlert: true,
  cooldown: '3d',
  requestsPerDay: 3,
  catastropheMargin: 0.25,
  gateTasks: 6,
  gateWaitDays: 21,
  keep: [],
};

// A written search ceiling must fit in the months the line writes: its monthly_ceiling and its canary_monthly_ceiling.
// A month Spotlight sizes from live spend is replays' answer, so replays checks a search's ceiling against it when the search is admitted.
const roomProblem = (
  ceiling: SpendCeiling,
  monthlyCeiling: SpendCeiling | null,
  canaryMonthlyCeiling: SpendCeiling | null,
): string | null => {
  const amount = (of: SpendCeiling) => `${of.amount} ${of.currency}`;

  if (monthlyCeiling && ceiling.isAbove(monthlyCeiling)) {
    return `the monthly_ceiling, ${amount(monthlyCeiling)}`;
  }

  return canaryMonthlyCeiling && ceiling.isAbove(canaryMonthlyCeiling)
    ? `the canary_monthly_ceiling, ${amount(canaryMonthlyCeiling)}`
    : null;
};

export class LineSearchPolicy {
  private constructor(
    readonly enabled: boolean,
    readonly monthlyCeiling: SpendCeiling | null,
    // Null when left out.
    readonly writtenCanaryMonthlyCeiling: SpendCeiling | null,
    readonly ceiling: SpendCeiling,
    readonly ceilingWritten: boolean,
    readonly period: SearchInterval,
    readonly onAlert: boolean,
    readonly cooldown: SearchInterval,
    readonly requestsPerDay: number,
    readonly catastropheMargin: number,
    readonly gateTasks: number,
    readonly gateWaitDays: number,
    readonly keep: readonly SearchableField[],
  ) {}

  static of(written: Partial<LineSearchPrimitives>): LineSearchPolicy {
    const input: LineSearchPrimitives = {
      ...BY_DEFAULT,
      ...Object.fromEntries(
        Object.entries(written).filter(
          ([, value]: [string, unknown]) => value !== undefined,
        ),
      ),
    };
    const ceiling = spendOf(
      'ceiling',
      input.ceiling ?? UNSIZED_SEARCH_CEILING,
      input.currency,
    );
    const monthlyCeiling =
      input.monthlyCeiling === null
        ? null
        : spendOf('monthlyCeiling', input.monthlyCeiling, input.currency, null);
    const canaryMonthlyCeiling =
      input.canaryMonthlyCeiling === null
        ? null
        : spendOf(
            'canaryMonthlyCeiling',
            input.canaryMonthlyCeiling,
            input.currency,
            null,
          );
    const period = intervalOf('period', input.period);
    const cooldown = intervalOf('cooldown', input.cooldown);
    const room =
      input.ceiling === null
        ? null
        : roomProblem(ceiling, monthlyCeiling, canaryMonthlyCeiling);

    if (room !== null) {
      throw new InvalidSearchPolicyError('ceiling', `must be at most ${room}`);
    }
    if (cooldown.isLongerThan(period)) {
      throw new InvalidSearchPolicyError(
        'cooldown',
        `must be at most the period, ${period.text}`,
      );
    }

    return new LineSearchPolicy(
      input.enabled,
      monthlyCeiling,
      canaryMonthlyCeiling,
      ceiling,
      input.ceiling !== null,
      period,
      input.onAlert,
      cooldown,
      countOf('requestsPerDay', input.requestsPerDay, MAX_REQUESTS_PER_DAY),
      marginOf(input.catastropheMargin),
      countOf('gateTasks', input.gateTasks, MAX_GATE_TASKS),
      countOf('gateWaitDays', input.gateWaitDays, MAX_GATE_WAIT_DAYS),
      keepOf(input.keep),
    );
  }

  static readonly DEFAULT = LineSearchPolicy.of({});

  get currency(): string {
    return this.ceiling.currency;
  }

  overrideProblem(
    station: StationSearchOverride,
  ): SearchOverrideProblem | null {
    const resolved = this.resolved(station);

    const room = resolved.ceilingSized
      ? null
      : roomProblem(
          resolved.ceiling,
          this.monthlyCeiling,
          this.writtenCanaryMonthlyCeiling,
        );

    if (room !== null) {
      return {
        field: 'ceiling',
        reason: `search ceiling must be at most the line's ${room}`,
      };
    }
    if (resolved.cooldown.isLongerThan(resolved.period)) {
      return {
        field: 'cooldown',
        reason: `search cooldown must be at most its period, ${resolved.period.text}`,
      };
    }

    return null;
  }

  resolvedFor(station: {
    readonly kind: StationKind;
    readonly search: StationSearchOverride | null;
  }): SearchPolicy | null {
    return station.kind === 'work' ? this.resolved(station.search) : null;
  }

  /** The search a work station has when its block leaves every search setting out. */
  inheritedByStation(): SearchPolicy {
    return this.resolved(null);
  }

  toPrimitives(): LineSearchPrimitives {
    return {
      enabled: this.enabled,
      monthlyCeiling: this.monthlyCeiling?.amount ?? null,
      canaryMonthlyCeiling: this.writtenCanaryMonthlyCeiling?.amount ?? null,
      currency: this.currency,
      ceiling: this.ceilingWritten ? this.ceiling.amount : null,
      period: this.period.text,
      onAlert: this.onAlert,
      cooldown: this.cooldown.text,
      requestsPerDay: this.requestsPerDay,
      catastropheMargin: this.catastropheMargin,
      gateTasks: this.gateTasks,
      gateWaitDays: this.gateWaitDays,
      keep: this.keep,
    };
  }

  equals(other: LineSearchPolicy): boolean {
    return (
      this.enabled === other.enabled &&
      (this.monthlyCeiling === null || other.monthlyCeiling === null
        ? this.monthlyCeiling === other.monthlyCeiling
        : this.monthlyCeiling.equals(other.monthlyCeiling)) &&
      (this.writtenCanaryMonthlyCeiling === null ||
      other.writtenCanaryMonthlyCeiling === null
        ? this.writtenCanaryMonthlyCeiling === other.writtenCanaryMonthlyCeiling
        : this.writtenCanaryMonthlyCeiling.equals(
            other.writtenCanaryMonthlyCeiling,
          )) &&
      this.ceiling.equals(other.ceiling) &&
      this.ceilingWritten === other.ceilingWritten &&
      this.period.equals(other.period) &&
      this.onAlert === other.onAlert &&
      this.cooldown.equals(other.cooldown) &&
      this.requestsPerDay === other.requestsPerDay &&
      this.catastropheMargin === other.catastropheMargin &&
      this.gateTasks === other.gateTasks &&
      this.gateWaitDays === other.gateWaitDays &&
      sameKeep(this.keep, other.keep)
    );
  }

  private resolved(station: StationSearchOverride | null): SearchPolicy {
    const ceiling =
      station === null || station.ceiling === null
        ? this.ceiling
        : SpendCeiling.of(station.ceiling, this.currency);

    return {
      enabled: station?.enabled ?? this.enabled,
      monthlyCeiling: this.monthlyCeiling,
      canaryMonthlyCeiling: this.writtenCanaryMonthlyCeiling,
      ceiling,
      ceilingSized: (station?.ceiling ?? null) === null && !this.ceilingWritten,
      ceilingOnStation: (station?.ceiling ?? null) !== null,
      period: station?.period ?? this.period,
      onAlert: station?.onAlert ?? this.onAlert,
      cooldown: station?.cooldown ?? this.cooldown,
      agent: station?.agent ?? null,
      iterations: station?.iterations ?? null,
      repeats: station?.repeats ?? null,
      objective: station?.objective ?? null,
      requestsPerDay: station?.requestsPerDay ?? this.requestsPerDay,
      catastropheMargin: this.catastropheMargin,
      gateTasks: this.gateTasks,
      gateWaitDays: this.gateWaitDays,
      keep: station?.keep ?? this.keep,
    };
  }
}

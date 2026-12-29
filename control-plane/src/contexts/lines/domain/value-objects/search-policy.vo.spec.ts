import { InvalidSearchPolicyError } from '@lines/domain/exceptions/invalid-search-policy.error';
import {
  LineSearchPolicy,
  SearchAgent,
  StationSearchOverride,
} from '@lines/domain/value-objects/search-policy.vo';
import { Effort } from '@shared-kernel/domain/value-objects/effort.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { SEARCHABLE_FIELDS } from '@shared-kernel/domain/value-objects/searchable-field';
import { describe, expect, it } from 'vitest';

const fieldOf = (made: () => unknown): string | null => {
  try {
    made();
  } catch (error) {
    if (error instanceof InvalidSearchPolicyError) {
      return error.field;
    }
    throw error;
  }

  return null;
};

describe('LineSearchPolicy', () => {
  it('is on by default, with a monthly ceiling and search ceilings Spotlight sizes, a canary month sized to what canaries need, a search every 7 days, 3 requested tests a day and a catastrophe margin of 0.25', () => {
    expect(LineSearchPolicy.DEFAULT.toPrimitives()).toEqual({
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
    });
  });

  it('keeps the fields it names, in one order, and nothing by default', () => {
    expect(LineSearchPolicy.DEFAULT.keep).toEqual([]);
    expect(
      LineSearchPolicy.of({ keep: ['model', 'harness', 'model'] }).keep,
    ).toEqual(['harness', 'model']);
    expect(
      LineSearchPolicy.of({ keep: ['model', 'harness'] }).equals(
        LineSearchPolicy.of({ keep: ['harness', 'model'] }),
      ),
    ).toBe(true);
    expect(
      LineSearchPolicy.of({ keep: ['model'] }).equals(LineSearchPolicy.DEFAULT),
    ).toBe(false);
  });

  it('keeps only fields a search may change, and leaves it one that changes how the station runs', () => {
    const everyRunField = SEARCHABLE_FIELDS.filter(
      (each) => each !== 'description',
    );

    expect(() => LineSearchPolicy.of({ keep: ['judge'] })).toThrow(
      'Search keep must list only fields a search may change (prompt, harness, model, effort, profile, skills, tools, decisions, memories, description), not judge.',
    );
    for (const keep of [SEARCHABLE_FIELDS, everyRunField]) {
      expect(() => LineSearchPolicy.of({ keep })).toThrow(
        'Search keep must leave at least one field besides description for the search to change.',
      );
      expect(fieldOf(() => StationSearchOverride.of({ keep }))).toBe('keep');
    }
    expect(
      LineSearchPolicy.of({ keep: everyRunField.slice(1) }).keep,
    ).toHaveLength(8);
  });

  it('gives a station the fields its line keeps, unless the station names its own, or none', () => {
    const line = LineSearchPolicy.of({ keep: ['model'] });
    const kept = (keep?: readonly string[]) =>
      line.resolvedFor({
        kind: 'work',
        search: StationSearchOverride.of({ keep }),
      })?.keep;

    expect(line.resolvedFor({ kind: 'work', search: null })?.keep).toEqual([
      'model',
    ]);
    expect(kept()).toEqual(['model']);
    expect(kept(['prompt'])).toEqual(['prompt']);
    expect(kept([])).toEqual([]);
    expect(
      StationSearchOverride.of({ keep: [] }).equals(
        StationSearchOverride.of({}),
      ),
    ).toBe(false);
  });

  it('takes a catastrophe margin above 0 and at most 1', () => {
    expect(
      LineSearchPolicy.of({ catastropheMargin: 0.1 }).catastropheMargin,
    ).toBe(0.1);
    expect(
      LineSearchPolicy.DEFAULT.resolvedFor({ kind: 'work', search: null })
        ?.catastropheMargin,
    ).toBe(0.25);

    for (const catastropheMargin of [0, -0.1, 1.5, Number.NaN]) {
      expect(() => LineSearchPolicy.of({ catastropheMargin })).toThrow(
        'Search catastrophe_margin must be above 0 and at most 1.',
      );
    }
  });

  it('waits for 6 new gate tasks for at most 21 days by default, and takes up to 30 tasks and 90 days', () => {
    expect(
      LineSearchPolicy.DEFAULT.resolvedFor({ kind: 'work', search: null }),
    ).toMatchObject({ gateTasks: 6, gateWaitDays: 21 });
    expect(
      LineSearchPolicy.of({ gateTasks: 30, gateWaitDays: 90 }).toPrimitives(),
    ).toMatchObject({ gateTasks: 30, gateWaitDays: 90 });
    expect(fieldOf(() => LineSearchPolicy.of({ gateTasks: 0 }))).toBe(
      'gateTasks',
    );
    expect(fieldOf(() => LineSearchPolicy.of({ gateTasks: 31 }))).toBe(
      'gateTasks',
    );
    expect(fieldOf(() => LineSearchPolicy.of({ gateWaitDays: 91 }))).toBe(
      'gateWaitDays',
    );
    expect(() => LineSearchPolicy.of({ gateWaitDays: 1.5 })).toThrow(
      'Search gate_wait_days must be a whole number from 1 to 90.',
    );
  });

  it('takes from 1 to 20 requested tests a day', () => {
    expect(LineSearchPolicy.of({ requestsPerDay: 20 }).requestsPerDay).toBe(20);
    expect(fieldOf(() => LineSearchPolicy.of({ requestsPerDay: 0 }))).toBe(
      'requestsPerDay',
    );
    expect(fieldOf(() => LineSearchPolicy.of({ requestsPerDay: 21 }))).toBe(
      'requestsPerDay',
    );
    expect(fieldOf(() => LineSearchPolicy.of({ requestsPerDay: 2.5 }))).toBe(
      'requestsPerDay',
    );
  });

  it('fills in what it leaves out from the default, in an upper-case currency', () => {
    expect(
      LineSearchPolicy.of({
        monthlyCeiling: 80,
        currency: ' eur ',
      }).toPrimitives(),
    ).toEqual({
      ...LineSearchPolicy.DEFAULT.toPrimitives(),
      monthlyCeiling: 80,
      currency: 'EUR',
    });
  });

  it('refuses a written search ceiling above the monthly ceiling, but not one it leaves out to be sized within the month (R11 F1)', () => {
    expect(
      fieldOf(() => LineSearchPolicy.of({ monthlyCeiling: 5, ceiling: 6 })),
    ).toBe('ceiling');
    expect(
      fieldOf(() => LineSearchPolicy.of({ monthlyCeiling: 5 })),
    ).toBeNull();
    expect(
      fieldOf(() => LineSearchPolicy.of({ canaryMonthlyCeiling: 8 })),
    ).toBeNull();
  });

  it('refuses a cooldown longer than its period', () => {
    expect(fieldOf(() => LineSearchPolicy.of({ period: '2d' }))).toBe(
      'cooldown',
    );
    expect(
      fieldOf(() => LineSearchPolicy.of({ period: '3d', cooldown: '72h' })),
    ).toBeNull();
  });

  it('names the field it refuses', () => {
    expect(fieldOf(() => LineSearchPolicy.of({ ceiling: 0 }))).toBe('ceiling');
    expect(
      fieldOf(() =>
        LineSearchPolicy.of({ monthlyCeiling: 2_000, ceiling: 1_001 }),
      ),
    ).toBe('ceiling');
    expect(fieldOf(() => LineSearchPolicy.of({ monthlyCeiling: -1 }))).toBe(
      'monthlyCeiling',
    );
    expect(fieldOf(() => LineSearchPolicy.of({ currency: 'dollars' }))).toBe(
      'currency',
    );
    expect(fieldOf(() => LineSearchPolicy.of({ period: '30m' }))).toBe(
      'period',
    );
    expect(fieldOf(() => LineSearchPolicy.of({ cooldown: 'soon' }))).toBe(
      'cooldown',
    );
  });

  it('resolves a work station’s policy, the station’s own settings first', () => {
    const resolved = LineSearchPolicy.DEFAULT.resolvedFor({
      kind: 'work',
      search: StationSearchOverride.of({
        enabled: false,
        ceiling: 20,
        cooldown: '12h',
        agent: SearchAgent.of({ harness: HarnessId.of('claude-code') }),
        iterations: 5,
        repeats: 2,
        objective: 'success',
        requestsPerDay: 6,
      }),
    });

    expect(resolved).toMatchObject({
      enabled: false,
      monthlyCeiling: null,
      canaryMonthlyCeiling: null,
      ceiling: { amount: 20, currency: 'USD' },
      period: { text: '7d' },
      onAlert: true,
      cooldown: { text: '12h' },
      iterations: 5,
      repeats: 2,
      objective: 'success',
      requestsPerDay: 6,
    });
    expect(resolved?.agent?.toPrimitives()).toEqual({
      harness: 'claude-code',
      model: null,
      effort: null,
    });
  });

  it('resolves a station with no settings of its own to the line’s policy', () => {
    expect(
      LineSearchPolicy.DEFAULT.resolvedFor({ kind: 'work', search: null }),
    ).toMatchObject({
      enabled: true,
      ceiling: { amount: 10 },
      agent: null,
      iterations: null,
      repeats: null,
      objective: null,
      requestsPerDay: 3,
    });
  });

  it('resolves no policy for a backlog or the completed station', () => {
    expect(
      LineSearchPolicy.DEFAULT.resolvedFor({ kind: 'backlog', search: null }),
    ).toBeNull();
    expect(
      LineSearchPolicy.DEFAULT.resolvedFor({ kind: 'completed', search: null }),
    ).toBeNull();
  });

  it('finds a station ceiling above the monthly ceiling at its ceiling', () => {
    const written = LineSearchPolicy.of({ monthlyCeiling: 50 });

    expect(
      written.overrideProblem(StationSearchOverride.of({ ceiling: 60 })),
    ).toEqual({
      field: 'ceiling',
      reason: expect.stringContaining('monthly_ceiling, 50 USD') as unknown,
    });
    expect(
      written.overrideProblem(StationSearchOverride.of({ ceiling: 50 })),
    ).toBeNull();
  });

  it('leaves a search ceiling to the month replays sizes when monthly_ceiling is left out', () => {
    expect(
      LineSearchPolicy.DEFAULT.overrideProblem(
        StationSearchOverride.of({ ceiling: 151 }),
      ),
    ).toBeNull();
    expect(LineSearchPolicy.of({ ceiling: 500 }).toPrimitives()).toMatchObject({
      ceiling: 500,
      monthlyCeiling: null,
    });
    expect(
      LineSearchPolicy.of({ ceiling: 60 }).resolvedFor({
        kind: 'work',
        search: StationSearchOverride.of({ ceiling: 100 }),
      })?.canaryMonthlyCeiling,
    ).toBeNull();
    expect(() => LineSearchPolicy.of({ canaryMonthlyCeiling: 0 })).toThrow(
      'Search canary_monthly_ceiling must be above 0.',
    );
  });

  it('keeps a search ceiling within a written canary ceiling', () => {
    expect(() =>
      LineSearchPolicy.of({ ceiling: 30, canaryMonthlyCeiling: 20 }),
    ).toThrow(
      'Search ceiling must be at most the canary_monthly_ceiling, 20 USD.',
    );
    expect(
      LineSearchPolicy.of({ canaryMonthlyCeiling: 20 }).overrideProblem(
        StationSearchOverride.of({ ceiling: 25 }),
      ),
    ).toEqual({
      field: 'ceiling',
      reason: expect.stringContaining(
        'canary_monthly_ceiling, 20 USD',
      ) as unknown,
    });
  });

  it('takes a station that writes no ceiling below a month smaller than the ceiling Spotlight starts from', () => {
    const station = StationSearchOverride.of({ objective: 'cost' });

    for (const written of [
      LineSearchPolicy.of({ monthlyCeiling: 5 }),
      LineSearchPolicy.of({ canaryMonthlyCeiling: 8 }),
    ]) {
      expect(written.overrideProblem(station)).toBeNull();
      expect(
        written.resolvedFor({ kind: 'work', search: station })?.ceilingSized,
      ).toBe(true);
    }
  });

  it('finds a resolved cooldown longer than the resolved period at its cooldown', () => {
    expect(
      LineSearchPolicy.DEFAULT.overrideProblem(
        StationSearchOverride.of({ period: '1d' }),
      ),
    ).toEqual({
      field: 'cooldown',
      reason: expect.stringContaining('period, 1d') as unknown,
    });
    expect(
      LineSearchPolicy.DEFAULT.overrideProblem(
        StationSearchOverride.of({ period: '1d', cooldown: '12h' }),
      ),
    ).toBeNull();
  });
});

describe('LineSearchPolicy.inheritedByStation', () => {
  it('gives a station that leaves its search settings out the line settings', () => {
    const line = LineSearchPolicy.of({ requestsPerDay: 5, cooldown: '1d' });
    const inherited = line.inheritedByStation();

    expect(inherited.requestsPerDay).toBe(5);
    expect(inherited.cooldown.text).toBe('1d');
    expect(inherited).toEqual(line.resolvedFor({ kind: 'work', search: null }));
  });
});

describe('StationSearchOverride', () => {
  it('leaves every setting it does not name to the line', () => {
    expect(StationSearchOverride.of({})).toMatchObject({
      enabled: null,
      ceiling: null,
      period: null,
      onAlert: null,
      cooldown: null,
      agent: null,
      iterations: null,
      repeats: null,
      objective: null,
      requestsPerDay: null,
    });
  });

  it('takes iterations from 1 to 10 and repeats from 1 to 5', () => {
    expect(
      StationSearchOverride.of({ iterations: 10, repeats: 5 }),
    ).toMatchObject({ iterations: 10, repeats: 5 });
    expect(fieldOf(() => StationSearchOverride.of({ iterations: 11 }))).toBe(
      'iterations',
    );
    expect(fieldOf(() => StationSearchOverride.of({ iterations: 1.5 }))).toBe(
      'iterations',
    );
    expect(fieldOf(() => StationSearchOverride.of({ repeats: 6 }))).toBe(
      'repeats',
    );
    expect(
      fieldOf(() => StationSearchOverride.of({ requestsPerDay: 21 })),
    ).toBe('requestsPerDay');
  });

  it('refuses a ceiling of 0 or above 1,000', () => {
    expect(fieldOf(() => StationSearchOverride.of({ ceiling: 0 }))).toBe(
      'ceiling',
    );
    expect(fieldOf(() => StationSearchOverride.of({ ceiling: 1_001 }))).toBe(
      'ceiling',
    );
  });

  it('refuses an objective other than success or cost', () => {
    expect(
      fieldOf(() => StationSearchOverride.of({ objective: 'speed' })),
    ).toBe('objective');
  });

  it('is equal to an override with the same settings', () => {
    const agent = SearchAgent.of({
      harness: HarnessId.of('claude-code'),
      effort: Effort.of('high'),
    });

    expect(
      StationSearchOverride.of({ ceiling: 5, cooldown: '1d', agent }).equals(
        StationSearchOverride.of({ ceiling: 5, cooldown: '24h', agent }),
      ),
    ).toBe(true);
    expect(
      StationSearchOverride.of({ ceiling: 5 }).equals(
        StationSearchOverride.of({ ceiling: 5, agent }),
      ),
    ).toBe(false);
  });
});

describe('SearchAgent', () => {
  it('reads as primitives', () => {
    expect(
      SearchAgent.of({
        harness: HarnessId.of('claude-code'),
        effort: Effort.of('high'),
      }).toPrimitives(),
    ).toEqual({ harness: 'claude-code', model: null, effort: 'high' });
  });

  it('sizes each search’s ceiling where neither the line nor the station writes one, and keeps a written one', () => {
    const sized = LineSearchPolicy.DEFAULT;
    const written = LineSearchPolicy.of({ ceiling: 21 });
    const override = StationSearchOverride.of({ ceiling: 30 });

    expect(
      sized.resolvedFor({ kind: 'work', search: null })?.ceilingSized,
    ).toBe(true);
    expect(
      sized.resolvedFor({ kind: 'work', search: override })?.ceilingSized,
    ).toBe(false);
    expect(
      written.resolvedFor({ kind: 'work', search: null })?.ceilingSized,
    ).toBe(false);
    expect(written.toPrimitives().ceiling).toBe(21);
    expect(LineSearchPolicy.of(sized.toPrimitives()).equals(sized)).toBe(true);
    expect(sized.equals(LineSearchPolicy.of({ ceiling: 10 }))).toBe(false);
  });
});

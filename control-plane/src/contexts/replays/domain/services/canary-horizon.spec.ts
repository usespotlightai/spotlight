import {
  type CanaryHorizon,
  canaryHorizonOf,
  daysToShowDropOf,
  type HorizonTerms,
  type StationBaseline,
} from '@replays/domain/services/canary-horizon';
import {
  type CanaryDecision,
  type CanaryRun,
  canaryReadingOf,
} from '@replays/domain/services/canary-reading';
import { describe, expect, it } from 'vitest';

// A busy station on tidepool: 40 runs a day, 5% sent back or held, 4% showing the pattern.
const RUNS_PER_DAY = 40;
const SENT_BACK = 0.05;
const CHECK_FAILED = 0.03;
const PATTERN = 0.04;

const TERMS: HorizonTerms = {
  share: 0.3,
  margin: 0.05,
  harmMargin: 0.1,
  alpha: 0.05,
  windowDays: 14,
};

const counted = (rate: number, of: number) => ({
  count: Math.round(rate * of),
  of,
});

const TIDEPOOL: StationBaseline = {
  runsPerDay: RUNS_PER_DAY,
  runs: 14 * RUNS_PER_DAY,
  sentBackOrHeld: counted(SENT_BACK, 14 * RUNS_PER_DAY),
  checkFailed: counted(CHECK_FAILED, 14 * RUNS_PER_DAY),
  pattern: counted(PATTERN, 14 * RUNS_PER_DAY),
};

const drawsFrom = (seed: number) => {
  let state = seed >>> 0;

  return (): number => {
    state = (state * 1_664_525 + 1_013_904_223) >>> 0;
    return state / 0x1_0000_0000;
  };
};

interface Arm {
  readonly sentBack: number;
  readonly checkFailed: number;
  readonly pattern: number;
}

const LIVE: Arm = {
  sentBack: SENT_BACK,
  checkFailed: CHECK_FAILED,
  pattern: PATTERN,
};

// Runs one canary as the reader would, every few runs, and its window end once the horizon is reached.
const canaryOf = (
  variant: Arm,
  horizon: Extract<CanaryHorizon, { decidable: true }>,
  seed: number,
): { readonly decision: CanaryDecision; readonly day: number } => {
  const draw = drawsFrom(seed);
  const runs: CanaryRun[] = [];
  const total = horizon.days * RUNS_PER_DAY;
  const terms = {
    aim: horizon.aim,
    margin: TERMS.margin,
    harmMargin: horizon.harmMargin,
    alpha: TERMS.alpha,
    ceiling: 1_000,
  };

  for (let at = 0; at < total; at += 1) {
    const arm = draw() < TERMS.share ? 'variant' : 'live';
    const rates = arm === 'variant' ? variant : LIVE;

    runs.push({
      runId: `run_${at}`,
      arm,
      settled: true,
      sentBackOrHeld: draw() < rates.sentBack,
      checkFailed: draw() < rates.checkFailed,
      pattern: draw() < rates.pattern,
      cost: 1,
    });

    const final = at === total - 1;

    if (at % 5 === 4 || final) {
      const { decision } = canaryReadingOf(runs, { ...terms, final }, 'signal');

      if (decision.kind !== 'continue') {
        return { decision, day: Math.ceil((at + 1) / RUNS_PER_DAY) };
      }
    }
  }

  throw new Error('the window end always decides');
};

const outcomesOf = (variant: Arm, canaries: number, salt: number) => {
  const horizon = canaryHorizonOf(TIDEPOOL, TERMS);

  if (!horizon.decidable) {
    throw new Error('tidepool should be decidable');
  }

  const ended = Array.from({ length: canaries }, (_, at) =>
    canaryOf(variant, horizon, (at + 1) * salt),
  );
  const share = (kind: CanaryDecision['kind']) =>
    ended.filter((each) => each.decision.kind === kind).length / canaries;

  return {
    pass: share('pass'),
    high:
      ended.filter(
        (each) =>
          each.decision.kind === 'pass' && each.decision.confidence === 'high',
      ).length / canaries,
    fail: share('fail'),
    patternUnclear: share('pattern-unclear'),
    unclear: share('unclear'),
    failDays: ended
      .filter((each) => each.decision.kind === 'fail')
      .map((each) => each.day),
  };
};

describe('the canary horizon', () => {
  it('decides a tidepool canary within its window, on a harm margin between the strict one and the line’s', () => {
    const horizon = canaryHorizonOf(TIDEPOOL, TERMS);

    const harmMargin = horizon.decidable ? horizon.harmMargin : null;

    expect(horizon).toMatchObject({ decidable: true, aim: 'pattern' });
    expect(horizon.days).toBeLessThanOrEqual(TERMS.windowDays);
    expect(harmMargin).toBeGreaterThanOrEqual(TERMS.margin);
    expect(harmMargin).toBeLessThanOrEqual(TERMS.harmMargin);
  });

  it('decides a busier station sooner, on a tighter harm margin', () => {
    const tidepool = canaryHorizonOf(TIDEPOOL, TERMS);
    const busier = canaryHorizonOf(
      { ...TIDEPOOL, runsPerDay: 4 * RUNS_PER_DAY },
      TERMS,
    );

    if (!tidepool.decidable || !busier.decidable) {
      throw new Error('both should be decidable');
    }
    expect(busier.days).toBeLessThan(tidepool.days);
    expect(busier.harmMargin).toBeLessThanOrEqual(tidepool.harmMargin);
  });

  it('says how long a quiet station would need, and that it is over the window', () => {
    expect(
      canaryHorizonOf({ ...TIDEPOOL, runsPerDay: 6 }, TERMS),
    ).toMatchObject({ decidable: false, aim: 'pattern' });
    expect(
      canaryHorizonOf({ ...TIDEPOOL, runsPerDay: 6 }, TERMS).days,
    ).toBeGreaterThan(TERMS.windowDays);
    expect(canaryHorizonOf({ ...TIDEPOOL, runsPerDay: 0 }, TERMS)).toEqual({
      decidable: false,
      aim: 'pattern',
      days: null,
    });
  });

  it('needs longer where the pattern’s signal reads fewer of the runs', () => {
    const tidepool = canaryHorizonOf(TIDEPOOL, TERMS);
    const halfRead = canaryHorizonOf(
      { ...TIDEPOOL, pattern: counted(PATTERN, 7 * RUNS_PER_DAY) },
      TERMS,
    );

    expect(halfRead.days).toBeGreaterThan(tidepool.days ?? 0);
  });

  it('runs as long as a person asks, within the window, on a tighter harm margin', () => {
    const asked = canaryHorizonOf(TIDEPOOL, { ...TERMS, atLeastDays: 14 });
    const tidepool = canaryHorizonOf(TIDEPOOL, TERMS);

    expect(asked).toMatchObject({ decidable: true, days: 14 });
    expect(asked.decidable && tidepool.decidable).toBe(true);
    expect(asked.decidable ? asked.harmMargin : 1).toBeLessThanOrEqual(
      tidepool.decidable ? tidepool.harmMargin : 0,
    );
    expect(
      canaryHorizonOf(TIDEPOOL, { ...TERMS, atLeastDays: 15 }),
    ).toMatchObject({ decidable: false, days: 15 });
  });

  it('says how long a canary would need to show a drop it saw, and that none would show a rise', () => {
    const halved = daysToShowDropOf(
      { live: { count: 16, of: 400 }, variant: { count: 3, of: 160 } },
      { share: 0.3, alpha: 0.05, runsPerDay: 40 },
    );

    expect(halved).toBeGreaterThan(11);
    expect(halved).toBeLessThan(90);
    expect(
      daysToShowDropOf(
        { live: { count: 16, of: 400 }, variant: { count: 8, of: 160 } },
        { share: 0.3, alpha: 0.05, runsPerDay: 40 },
      ),
    ).toBeNull();
  });

  it('cannot show a pattern gone that live runs barely show', () => {
    expect(
      canaryHorizonOf({ ...TIDEPOOL, pattern: { count: 0, of: 560 } }, TERMS),
    ).toMatchObject({ decidable: false });
  });

  it('aims at no worse without the pattern’s signal, which tidepool’s volume cannot decide in a window', () => {
    const horizon = canaryHorizonOf({ ...TIDEPOOL, pattern: null }, TERMS);

    expect(horizon).toMatchObject({ decidable: false, aim: 'no-worse' });
    expect(horizon.days).toBeGreaterThan(TERMS.windowDays);
    expect(
      canaryHorizonOf({ ...TIDEPOOL, pattern: null, runsPerDay: 400 }, TERMS),
    ).toMatchObject({ decidable: true, aim: 'no-worse', harmMargin: 0.05 });
  });
});

// Each simulates thousands of canaries, which takes a busy computer more than the usual five seconds.
describe('a pattern canary at tidepool volume', { timeout: 30_000 }, () => {
  const CANARIES = 300;

  it('rarely passes a config that leaves the pattern as it was, and rarely fails it', () => {
    const ended = outcomesOf(LIVE, CANARIES, 7_919);

    expect(ended.pass).toBeLessThanOrEqual(TERMS.alpha);
    expect(ended.fail).toBeLessThanOrEqual(TERMS.alpha);
    expect(ended.patternUnclear).toBeGreaterThan(0.9);
  });

  it('rarely passes a config that removes the pattern but sends back more work than the harm margin allows', () => {
    const ended = outcomesOf(
      { ...LIVE, pattern: 0, sentBack: SENT_BACK + TERMS.harmMargin },
      CANARIES,
      104_729,
    );

    expect(ended.pass).toBeLessThanOrEqual(TERMS.alpha);
  });

  it('passes most configs that remove the pattern and change nothing else, at medium confidence, and fails almost none', () => {
    const ended = outcomesOf({ ...LIVE, pattern: 0 }, CANARIES, 31_337);

    expect(ended.pass).toBeGreaterThan(0.6);
    expect(ended.high).toBeLessThan(0.05);
    expect(ended.fail).toBeLessThanOrEqual(TERMS.alpha);
  });

  it('leaves a fix that halves the pattern inconclusive rather than failing it', () => {
    const ended = outcomesOf(
      { ...LIVE, pattern: PATTERN / 2 },
      CANARIES,
      65_537,
    );

    expect(ended.fail).toBeLessThanOrEqual(TERMS.alpha);
    expect(ended.patternUnclear).toBeGreaterThan(0.5);
  });

  it('still fails a clearly worse config early', () => {
    const ended = outcomesOf({ ...LIVE, sentBack: 0.3 }, CANARIES, 271_828);
    const days = [...ended.failDays].sort((one, other) => one - other);

    expect(ended.fail).toBeGreaterThan(0.85);
    expect(ended.pass).toBe(0);
    expect(days[Math.floor(days.length / 2)]).toBeLessThanOrEqual(7);
  });
});

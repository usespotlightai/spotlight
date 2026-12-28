import {
  type AgentSpend,
  agentSpendOf,
} from '@runs/domain/services/agent-spend';
import { changedLinesOf } from '@runs/domain/services/change-hunks';
import {
  type CalledStep,
  toolUseOf,
} from '@runs/domain/services/tool-attribution';
import { lastAttemptsDiff } from '@runs/domain/services/unified-diff';
import type { Money } from '@runs/domain/value-objects/money.vo';
import { faulted } from '@runs/domain/value-objects/step-status';
import { Tokens } from '@runs/domain/value-objects/tokens.vo';
import { ToolUse } from '@runs/domain/value-objects/tool-use.vo';
import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';
import { ModelUsage } from '@shared-kernel/domain/value-objects/model-usage.vo';

export interface SpentReading {
  readonly used: number;
  readonly size: number;
  readonly cost: Money | null;
}

interface StepReading {
  readonly status: string | null;
  readonly change: {
    readonly path: string | null;
    readonly before: string;
    readonly after: string;
  } | null;
}

export interface AttemptReading {
  readonly handedOver: boolean;
  readonly ms: number | null;
  readonly steps: readonly StepReading[];
  readonly spent: SpentReading | null;
  readonly spentBySession: ReadonlyMap<string, SpentReading>;
  // The running total that each session last reported; null where it last named no cost.
  readonly sessionTotals: ReadonlyMap<string, Money | null>;
  readonly tokens: Tokens;
  readonly metered: ModelUsage;
  readonly calls: readonly CalledStep[];
  readonly usageUnreadable: boolean;
  readonly contextOverflowed: boolean;
  // Lines the working copy's diff changed when the attempt handed over; null when the runner did not diff it.
  readonly workingCopyChangedLines: number | null;
}

const latestSessions = (
  readings: readonly AttemptReading[],
): readonly SpentReading[] => {
  const bySession = new Map<string, SpentReading>();

  for (const reading of readings) {
    for (const [session, spent] of reading.spentBySession) {
      bySession.set(session, spent);
    }
  }

  return [...bySession.values()];
};

const summed = (costs: readonly Money[]): Money | null =>
  costs.reduce<Money | null>(
    (sum, cost) => (sum ? sum.plus(cost) : cost),
    null,
  );

const costByCurrency = (sessions: readonly SpentReading[]): Money[] => {
  const costs = new Map<string, Money>();

  for (const { cost } of sessions) {
    if (cost) {
      const existing = costs.get(cost.currency);
      costs.set(cost.currency, existing ? existing.plus(cost) : cost);
    }
  }

  return [...costs.values()];
};

const latestSpentOf = (every: readonly AttemptReading[]): SpentReading | null =>
  every
    .filter((reading) => reading.handedOver)
    .map((reading) => reading.spent)
    .filter((each) => each !== null)
    .pop() ?? null;

const harnessCostOf = (
  latest: SpentReading | null,
  sessions: readonly SpentReading[],
): Money | null =>
  latest
    ? summed(
        sessions.flatMap((each) =>
          each.cost && each.cost.currency === latest.cost?.currency
            ? [each.cost]
            : [],
        ),
      )
    : null;

export const harnessCostAcross = (
  every: readonly AttemptReading[],
): Money | null => harnessCostOf(latestSpentOf(every), latestSessions(every));

export const meteredAcross = (every: readonly AttemptReading[]): ModelUsage =>
  every.reduce((all, reading) => all.plus(reading.metered), ModelUsage.none());

const tokensAcross = (readings: readonly AttemptReading[]): Tokens =>
  readings.reduce(
    (all, reading) => all.plus(reading.tokens),
    Tokens.UNREPORTED,
  );

const agentSpendAcross = (every: readonly AttemptReading[]): AgentSpend => {
  const sessions = latestSessions(every);

  return agentSpendOf({
    costs: costByCurrency(sessions),
    unpricedSessions: sessions.filter((each) => each.cost === null).length,
    called:
      sessions.length > 0 ||
      !tokensAcross(every.filter((reading) => reading.handedOver)).equals(
        Tokens.UNREPORTED,
      ),
    metered: meteredAcross(every),
  });
};

const reportsAnInvalidValue = (error: unknown): boolean =>
  error instanceof DomainError && error.kind === 'invalid';

export const UNKNOWN_USAGE_REASONS = [
  'journal-unreadable',
  'usage-entry-unreadable',
  'recording-failed',
] as const;

export type UnknownUsageReason = (typeof UNKNOWN_USAGE_REASONS)[number];

export interface UsageMeasures {
  readonly ms: number | null;
  readonly steps: number;
  readonly errors: number;
  readonly changedLines: number;
  readonly contextTokens: number | null;
  readonly contextWindow: number | null;
  // A turn failed because the conversation no longer fit the context window. The context reading is from before the overflow, so it understates how full the context got.
  readonly contextOverflowed: boolean;
  readonly harnessCost: Money | null;
  readonly spentCosts: readonly Money[];
  readonly unpricedCalls: number;
  readonly tokens: Tokens;
  readonly tools: ToolUse;
  readonly metered: ModelUsage;
}

const derivedFrom = (
  every: readonly AttemptReading[],
  skillHomes: readonly string[],
): UsageMeasures => {
  const readings = every.filter((reading) => reading.handedOver);
  const took = readings.flatMap((reading) =>
    reading.ms === null ? [] : [reading.ms],
  );
  const steps = readings.flatMap((reading) => reading.steps);
  const latest = latestSpentOf(every);
  const spend = agentSpendAcross(every);

  return {
    ms: took.length > 0 ? took.reduce((sum, ms) => sum + ms, 0) : null,
    steps: steps.length,
    errors: steps.filter((step) => faulted(step.status)).length,
    changedLines:
      lastAttemptsDiff(readings, (each) => each.workingCopyChangedLines) ??
      changedLinesOf(
        steps.flatMap((step) => (step.change ? [step.change] : [])),
      ),
    contextTokens: latest?.used ?? null,
    contextWindow: latest?.size ?? null,
    contextOverflowed: readings.some((reading) => reading.contextOverflowed),
    harnessCost: harnessCostOf(latest, latestSessions(every)),
    spentCosts: spend.spentCosts,
    unpricedCalls: spend.unpricedCalls,
    tokens: tokensAcross(readings),
    tools: toolUseOf(
      readings.flatMap((reading) => reading.calls),
      skillHomes,
    ),
    metered: meteredAcross(every),
  };
};

/** The running totals that the next run of the same sessions counts from. A session without a known total keeps the one from before, so the next run counts what is missing. */
export const sessionTotalsAcross = (
  every: readonly AttemptReading[],
): ReadonlyMap<string, Money> => {
  const latest = new Map(every.flatMap((each) => [...each.sessionTotals]));

  return new Map(
    [...latest].flatMap(([session, total]) =>
      total ? [[session, total] as const] : [],
    ),
  );
};

export const usageUnreadableIn = (every: readonly AttemptReading[]): boolean =>
  every.some((reading) => reading.usageUnreadable);

export class MeasuredRunUsage implements UsageMeasures {
  readonly known = true;
  readonly ms: number | null;
  readonly steps: number;
  readonly errors: number;
  readonly changedLines: number;
  readonly contextTokens: number | null;
  readonly contextWindow: number | null;
  readonly contextOverflowed: boolean;
  readonly harnessCost: Money | null;
  readonly spentCosts: readonly Money[];
  readonly unpricedCalls: number;
  readonly tokens: Tokens;
  readonly tools: ToolUse;
  readonly metered: ModelUsage;

  private constructor(usage: UsageMeasures) {
    this.ms = usage.ms;
    this.steps = usage.steps;
    this.errors = usage.errors;
    this.changedLines = usage.changedLines;
    this.contextTokens = usage.contextTokens;
    this.contextWindow = usage.contextWindow;
    this.contextOverflowed = usage.contextOverflowed;
    this.harnessCost = usage.harnessCost;
    this.spentCosts = usage.spentCosts;
    this.unpricedCalls = usage.unpricedCalls;
    this.tokens = usage.tokens;
    this.tools = usage.tools;
    this.metered = usage.metered;
  }

  static of(usage: UsageMeasures): MeasuredRunUsage {
    return new MeasuredRunUsage(usage);
  }
}

export class UnknownRunUsage {
  readonly known = false;

  private constructor(readonly reason: UnknownUsageReason) {}

  static because(reason: UnknownUsageReason): UnknownRunUsage {
    return new UnknownRunUsage(reason);
  }
}

export type RunUsage = MeasuredRunUsage | UnknownRunUsage;

const across = (
  every: readonly AttemptReading[],
  skillHomes: readonly string[],
): RunUsage =>
  usageUnreadableIn(every)
    ? UnknownRunUsage.because('usage-entry-unreadable')
    : MeasuredRunUsage.of(derivedFrom(every, skillHomes));

export const RunUsage = {
  DUE_MS: 15 * 60_000,

  RECORDING_ATTEMPTS: 5,

  SWEEP_OVERLAP_MS: 60 * 60_000,

  across,

  readFrom(
    journal: () => readonly AttemptReading[],
    skillHomes: readonly string[],
  ): RunUsage {
    try {
      return across(journal(), skillHomes);
    } catch (error) {
      if (reportsAnInvalidValue(error)) {
        return UnknownRunUsage.because('journal-unreadable');
      }

      throw error;
    }
  },
};

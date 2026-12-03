import { rateOf } from '@insights/domain/services/measures';
import type { Money } from '@insights/domain/value-objects/run-usage.vo';
import {
  SPEND_PURPOSES,
  type SpendPurpose,
  type SpendSource,
  spendPurposeOf,
} from '@insights/domain/value-objects/spend-purpose';

export const COST_SLICE_KINDS = [
  'harness',
  'model',
  'tool-models',
  'station',
  'agent-chats',
  'repository',
] as const;

type CostSliceKind = (typeof COST_SLICE_KINDS)[number];

export interface CostSlice {
  readonly kind: CostSliceKind;
  readonly key: string | null;
  readonly amount: number;
  readonly share: number | null;
  readonly runs: number;
  readonly traced: boolean;
}

export const FLOW_NODE_KINDS = [
  'model',
  'tool-models',
  'station',
  'agent-chats',
  'repository',
] as const;

type FlowNodeKind = (typeof FLOW_NODE_KINDS)[number];

export interface FlowNode {
  readonly id: string;
  readonly kind: FlowNodeKind;
  readonly key: string | null;
}

export interface FlowLink {
  readonly source: string;
  readonly target: string;
  readonly amount: number;
}

export interface CacheUse {
  readonly input: number | null;
  readonly cacheRead: number | null;
  readonly cacheWrite: number | null;
  readonly cacheRate: number | null;
}

export interface StationCacheUse extends CacheUse {
  readonly stationId: string;
}

export interface PurposeSlice {
  readonly purpose: SpendPurpose;
  readonly amount: number;
  readonly share: number | null;
  readonly runs: number;
}

export interface CostBreakdown {
  readonly spend: Money | null;
  /** The part of spend the station and Agent chat runs made, which the slices and the flow split. */
  readonly runSpend: Money | null;
  readonly byPurpose: readonly PurposeSlice[];
  readonly meteredSpend: Money | null;
  readonly unpriced: number;
  readonly mixedCurrencies: boolean;
  readonly byHarness: readonly CostSlice[];
  readonly byModel: readonly CostSlice[];
  readonly byStation: readonly CostSlice[];
  readonly byRepository: readonly CostSlice[];
  readonly nodes: readonly FlowNode[];
  readonly links: readonly FlowLink[];
  readonly cache: CacheUse;
  readonly cacheByStation: readonly StationCacheUse[];
}

const COST_PARTS = [
  'harness',
  'model',
  'tool-models',
  'station',
  'repository',
] as const;

type CostPart = (typeof COST_PARTS)[number];

export interface CostPlace {
  readonly run: number;
  readonly offset: number;
}

export interface CostShareCount {
  readonly part: CostPart;
  /** For a station, none is the team's Agent chats, which run at no station. */
  readonly key: string | null;
  readonly amount: number;
  readonly runs: number;
  readonly stationRuns: number;
  readonly first: CostPlace;
}

interface FlowEnd {
  readonly kind: Exclude<FlowNodeKind, 'agent-chats'>;
  readonly key: string | null;
}

export interface CostLinkCount {
  readonly source: FlowEnd;
  readonly target: FlowEnd;
  readonly amount: number;
  readonly first: CostPlace;
}

export interface CacheTotals {
  readonly input: number;
  readonly cacheRead: number;
  readonly cacheWrite: number | null;
}

interface StationCacheTotals {
  readonly stationId: string;
  readonly first: number;
  readonly cache: CacheTotals | null;
}

export interface SourceSpendCount {
  readonly source: SpendSource;
  readonly amount: number;
  readonly runs: number;
}

export interface CostCounts {
  readonly spend: Money | null;
  readonly meteredSpend: Money | null;
  readonly unpriced: number;
  readonly mixedCurrencies: boolean;
  readonly sources: readonly SourceSpendCount[];
  readonly shares: readonly CostShareCount[];
  readonly links: readonly CostLinkCount[];
  readonly cache: CacheTotals | null;
  readonly cacheByStation: readonly StationCacheTotals[];
}

export interface CostCountsInPeriod {
  readonly current: CostCounts;
  readonly spendBefore: Money | null;
}

const AGENT_CHATS: Omit<FlowNode, 'id'> = { kind: 'agent-chats', key: null };

const inAgentChats = (kind: CostPart, key: string | null): boolean =>
  kind === 'station' && key === null;

const flowNodeOf = ({ kind, key }: FlowEnd): Omit<FlowNode, 'id'> =>
  inAgentChats(kind, key) ? AGENT_CHATS : { kind, key };

const nodeId = (end: FlowEnd): string => {
  const { kind, key } = flowNodeOf(end);

  return `${kind}:${key ?? ''}`;
};

const cacheUseOf = (totals: CacheTotals | null): CacheUse =>
  totals
    ? {
        ...totals,
        cacheRate: rateOf(
          totals.cacheRead,
          totals.input + totals.cacheRead + (totals.cacheWrite ?? 0),
        ),
      }
    : { input: null, cacheRead: null, cacheWrite: null, cacheRate: null };

const inFirstOrder = <T extends { readonly first: CostPlace }>(
  items: readonly T[],
): T[] =>
  [...items].sort(
    (a, b) => a.first.run - b.first.run || a.first.offset - b.first.offset,
  );

const STAGES: Record<FlowNodeKind, number> = {
  model: 0,
  'tool-models': 0,
  station: 1,
  'agent-chats': 1,
  repository: 2,
};

const byStageThenAmount = <
  T extends { readonly amount: number; readonly first: CostPlace },
>(
  stageOf: (item: T) => number,
  items: readonly T[],
): T[] =>
  inFirstOrder(items).sort(
    (a, b) => stageOf(a) - stageOf(b) || b.amount - a.amount,
  );

const byInputSpent = (
  stations: readonly StationCacheTotals[],
): StationCacheTotals[] =>
  [...stations]
    .sort((a, b) => a.first - b.first)
    .sort((a, b) => (b.cache?.input ?? -1) - (a.cache?.input ?? -1));

const RUN_PURPOSES: readonly SpendPurpose[] = ['task-runs', 'agent-chats'];

export const purposeSlicesFrom = (
  spend: Money | null,
  sources: readonly SourceSpendCount[],
): readonly PurposeSlice[] => {
  if (!spend) {
    return [];
  }

  const totals = new Map<SpendPurpose, { amount: number; runs: number }>();

  for (const { source, amount, runs } of sources) {
    const purpose = spendPurposeOf(source);
    const total = totals.get(purpose) ?? { amount: 0, runs: 0 };

    totals.set(purpose, {
      amount: total.amount + amount,
      runs: total.runs + runs,
    });
  }

  return SPEND_PURPOSES.flatMap((purpose) => {
    const total = totals.get(purpose);

    return total
      ? [{ purpose, ...total, share: rateOf(total.amount, spend.amount) }]
      : [];
  }).sort((a, b) => b.amount - a.amount);
};

const runSpendOf = (
  spend: Money | null,
  purposes: readonly PurposeSlice[],
): Money | null =>
  spend && {
    amount: purposes
      .filter((each) => RUN_PURPOSES.includes(each.purpose))
      .reduce((sum, each) => sum + each.amount, 0),
    currency: spend.currency,
  };

export const costBreakdownFrom = (counts: CostCounts): CostBreakdown => {
  const { spend } = counts;
  const priced = spend !== null;
  const byPurpose = purposeSlicesFrom(spend, counts.sources);
  const runSpend = runSpendOf(spend, byPurpose);
  const slicesOf = (...parts: readonly CostPart[]): readonly CostSlice[] =>
    runSpend
      ? inFirstOrder(counts.shares.filter((each) => parts.includes(each.part)))
          .sort((a, b) => b.amount - a.amount)
          .map(({ part, key, amount, runs, stationRuns }) => ({
            kind: inAgentChats(part, key) ? 'agent-chats' : part,
            key,
            amount,
            share: rateOf(amount, runSpend.amount),
            runs,
            traced: stationRuns > 0,
          }))
      : [];

  return {
    spend: counts.spend,
    runSpend,
    byPurpose,
    meteredSpend: priced ? counts.meteredSpend : null,
    unpriced: counts.unpriced,
    mixedCurrencies: counts.mixedCurrencies,
    byHarness: slicesOf('harness', 'tool-models'),
    byModel: slicesOf('model', 'tool-models'),
    byStation: slicesOf('station'),
    byRepository: slicesOf('repository'),
    nodes: priced
      ? byStageThenAmount(
          (each) => STAGES[each.kind],
          counts.shares.flatMap((each) =>
            each.part === 'harness' ? [] : [{ ...each, kind: each.part }],
          ),
        ).map((end) => ({ id: nodeId(end), ...flowNodeOf(end) }))
      : [],
    links: priced
      ? byStageThenAmount((each) => STAGES[each.source.kind], counts.links).map(
          (each) => ({
            source: nodeId(each.source),
            target: nodeId(each.target),
            amount: each.amount,
          }),
        )
      : [],
    cache: cacheUseOf(counts.cache),
    cacheByStation: byInputSpent(counts.cacheByStation).map((each) => ({
      stationId: each.stationId,
      ...cacheUseOf(each.cache),
    })),
  };
};

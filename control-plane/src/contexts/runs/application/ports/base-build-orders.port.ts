import type { BaseOrder } from '@runs/domain/value-objects/base-order.vo';

export const BASE_BUILD_ORDERS = Symbol('BASE_BUILD_ORDERS');

export interface BaseBuildRequester {
  readonly kind: 'pool' | 'trust';
  readonly id: string;
}

export type BaseBuildState = 'building' | 'built' | 'failed';

interface BaseBuildTimings {
  readonly open: number | null;
  readonly warm: number | null;
  readonly snapshot: number | null;
  readonly close: number | null;
}

export interface BaseBuildRecord {
  readonly id: string;
  readonly name: string;
  readonly from: string | null;
  readonly state: BaseBuildState;
  readonly error: string | null;
  readonly timings: BaseBuildTimings;
}

export interface BaseBuildHostReport {
  readonly hostId: string;
  readonly outcome: Exclude<BaseBuildState, 'building'>;
  readonly error: string | null;
  readonly timings: BaseBuildTimings;
}

export interface BaseBuildOrdersPort {
  order(
    order: BaseOrder,
    requester: BaseBuildRequester,
    at: Date,
  ): Promise<BaseBuildRecord>;

  find(
    id: string,
    requester: BaseBuildRequester,
    at: Date,
  ): Promise<BaseBuildRecord | null>;

  report(
    id: string,
    requester: BaseBuildRequester,
    report: BaseBuildHostReport,
    at: Date,
  ): Promise<BaseBuildRecord | null>;
}

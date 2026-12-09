import type { CredentialSourceRef } from '@runners/application/ports/runner-authenticator.port';
import type { WarmSandboxOrder } from '@runners/application/ports/warm-sandboxes.port';
import { GONE_RETENTION_MS } from '@runners/domain/aggregates/sandbox.aggregate';
import {
  BASE_BUILD_MOST_ERROR,
  BASE_BUILD_WINDOW_MS,
  BASE_CLAIM_WINDOW_MS,
} from '@runners/domain/value-objects/base-build.vo';
import { spokenDuration } from '@shared-kernel/domain/spoken-duration';

export const BASE_BUILDS = Symbol('BASE_BUILDS');

export const BASE_BUILD_WINDOWS = {
  claim: spokenDuration(BASE_CLAIM_WINDOW_MS),
  report: spokenDuration(BASE_BUILD_WINDOW_MS),
  builtRecently: spokenDuration(GONE_RETENTION_MS),
} as const;

export const BASE_BUILD_ERROR_CHARACTERS = BASE_BUILD_MOST_ERROR;

export type BaseBuildStateView = 'building' | 'built' | 'failed';

interface BaseTimingsView {
  readonly open: number | null;
  readonly warm: number | null;
  readonly snapshot: number | null;
  readonly close: number | null;
}

export interface BaseBuildOrder {
  readonly warm: WarmSandboxOrder;
  readonly requester: CredentialSourceRef;
  readonly store: string;
  readonly name: string;
  readonly from: string | null;
}

export interface FetchingBaseBuild {
  readonly workspaceId: string;
  readonly lineId: string;
}

export interface BaseBuildView {
  readonly id: string;
  readonly name: string;
  readonly from: string | null;
  readonly state: BaseBuildStateView;
  readonly error: string | null;
  readonly timings: BaseTimingsView;
}

export interface BaseBuildReportInput {
  readonly outcome: Exclude<BaseBuildStateView, 'building'>;
  readonly error: string | null;
  readonly timings: Partial<BaseTimingsView>;
}

export interface BaseBuildsPort {
  request(order: BaseBuildOrder, at: Date): Promise<BaseBuildView>;

  fetching(
    id: string,
    requester: CredentialSourceRef,
    at: Date,
  ): Promise<FetchingBaseBuild | null>;

  find(
    id: string,
    requester: CredentialSourceRef,
    at: Date,
  ): Promise<BaseBuildView | null>;

  report(
    id: string,
    requester: CredentialSourceRef,
    hostId: string,
    report: BaseBuildReportInput,
    at: Date,
  ): Promise<BaseBuildView | null>;
}

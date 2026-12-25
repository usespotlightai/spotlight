import type { UseQueryResult } from '@tanstack/react-query';

import { UnreadableAnswer } from '@/lib/api-client';
import { t } from '@/lib/i18n';
import { isGatewayStatus, sentRequestOf } from '@/lib/request-failure';

export class ServerUnreachable extends Error {
  constructor() {
    super(t('common.serverOutage.cannotReachServer'));
    this.name = 'ServerUnreachable';
  }
}

export const isUnreachable = (thrown: unknown): boolean => {
  if (
    thrown instanceof ServerUnreachable ||
    thrown instanceof UnreadableAnswer
  ) {
    return true;
  }

  const sent = sentRequestOf(thrown);
  return (
    sent !== null && (sent.status === null || isGatewayStatus(sent.status))
  );
};

const RETRY_FIRST_MS = 1000;
const RETRY_MAX_MS = 30_000;

export const unreachableRetryDelay = (failures: number): number =>
  Math.min(RETRY_FIRST_MS * 2 ** failures, RETRY_MAX_MS);

export const retryWhileUnreachable =
  (otherRetries: number) =>
  (failures: number, thrown: Error): boolean =>
    isUnreachable(thrown) || failures < otherRetries;

export const waitingForServer = (
  query: Pick<UseQueryResult, 'data' | 'failureReason'>,
): boolean => query.data === undefined && isUnreachable(query.failureReason);

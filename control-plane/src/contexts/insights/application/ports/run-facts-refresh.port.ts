import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export const RUN_FACTS_REFRESH = Symbol('INSIGHTS_RUN_FACTS_REFRESH');

// Projects the runs' facts again, as when the cause of a send-back of them changed; insights provides this port.
export interface RunFactsRefreshPort {
  ofRuns(runIds: readonly RunId[]): Promise<void>;
}

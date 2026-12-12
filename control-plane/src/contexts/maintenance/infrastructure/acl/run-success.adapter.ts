import type { RunFactsRefreshPort } from '@insights/application/ports/run-facts-refresh.port';
import type { RunSuccessPort } from '@maintenance/application/ports/run-success.port';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export class RunSuccess implements RunSuccessPort {
  constructor(private readonly facts: RunFactsRefreshPort) {}

  sendBackCauseChanged(runIds: readonly RunId[]): Promise<void> {
    return this.facts.ofRuns(runIds);
  }
}

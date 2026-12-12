import type {
  SendBackCauseDto,
  SendBackCausesPort,
} from '@insights/application/ports/send-back-causes.port';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import {
  faultedAtOf,
  sendBackCausesOf,
} from '@maintenance/domain/services/send-back-causes';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export class SendBackCauses implements SendBackCausesPort {
  constructor(
    private readonly corrections: Pick<CorrectionRepository, 'ofRuns'>,
  ) {}

  async outsideAmong(
    runs: readonly RunId[],
  ): Promise<ReadonlyMap<string, SendBackCauseDto>> {
    return runs.length === 0
      ? new Map()
      : sendBackCausesOf(await this.corrections.ofRuns(runs));
  }

  async faultedAmong(
    runs: readonly RunId[],
  ): Promise<ReadonlyMap<string, Date>> {
    return runs.length === 0
      ? new Map()
      : faultedAtOf(await this.corrections.ofRuns(runs));
  }
}

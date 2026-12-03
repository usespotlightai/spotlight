import type { Principal } from '@shared-kernel/domain/value-objects/principal.vo';

export class ReadStationCalibrationQuery {
  constructor(
    readonly teamId: string,
    readonly stationId: string,
    readonly principal: Principal,
  ) {}
}

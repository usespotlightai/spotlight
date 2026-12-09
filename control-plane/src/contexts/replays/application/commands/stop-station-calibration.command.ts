import type { Actor } from '@shared-kernel/domain/value-objects/actor.vo';

export class StopStationCalibrationCommand {
  constructor(
    readonly teamId: string,
    readonly stationId: string,
    readonly replayId: string,
    readonly actor: Actor,
  ) {}
}

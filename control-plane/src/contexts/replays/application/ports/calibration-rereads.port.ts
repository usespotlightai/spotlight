export const CALIBRATION_REREADS = Symbol('REPLAYS_CALIBRATION_REREADS');

// Replays read their station's calibrations again when a run moves to another side of them: the team retracted a correction of it, or undid that (maintenance calls this).
export interface CalibrationRereadsPort {
  sidesChanged(stationId: string): Promise<void>;
}

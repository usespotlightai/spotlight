import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

export interface StationPass {
  readonly from: StationId;
  readonly to: StationId;
}

const positionOf = (
  stations: readonly StationId[],
  station: StationId,
): number => stations.findIndex((each) => each.equals(station));

export const sendsBack = (
  stations: readonly StationId[],
  pass: StationPass,
): boolean => {
  const from = positionOf(stations, pass.from);
  const to = positionOf(stations, pass.to);

  return from >= 0 && to >= 0 && to < from;
};

export const reviewsTheWorkOf = (
  stations: readonly StationId[],
  pass: StationPass,
  reviewed: StationId,
): boolean => sendsBack(stations, pass) && reviewed.equals(pass.to);

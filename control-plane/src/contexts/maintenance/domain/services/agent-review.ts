import type { RunTrigger } from '@maintenance/domain/value-objects/run-trigger';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

export interface StationPass {
  readonly from: StationId;
  readonly to: StationId;
}

type HandOver = Extract<RunTrigger, { kind: 'hand-over' }>;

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

// A run that passes work back gives its own finding on the work only when it was ordered on the hand-over of the station it passes back to. Ordered on a request, such as a pull request comment, it relays what a person asked for.
export const reviewsTheHandOver = (
  pass: StationPass,
  trigger: RunTrigger,
): trigger is HandOver =>
  trigger.kind === 'hand-over' && trigger.stationId.equals(pass.to);

export const reviewedHandOverOf = (
  stations: readonly StationId[],
  pass: StationPass,
  trigger: RunTrigger,
): HandOver | null =>
  sendsBack(stations, pass) && reviewsTheHandOver(pass, trigger)
    ? trigger
    : null;

import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { UnknownStationError } from '@work/domain/exceptions/unknown-station.error';
import type { OpenAsk } from '@work/domain/services/conversation-audience';
import {
  type HeldFor,
  type HoldViewer,
  HoldRights,
} from '@work/domain/services/hold-rights';
import { PassOn } from '@work/domain/services/pass-on';
import { SendBack } from '@work/domain/services/send-back';
import type { MoveDenial } from '@work/domain/value-objects/line-denial';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import type { Station } from '@work/domain/value-objects/station.vo';

export interface HandMovedTask {
  readonly stationId: StationId;
  readonly hold: HeldFor | null;
  readonly awaiting: { readonly ask: OpenAsk | null } | null;
  readonly finished: boolean;
  readonly blocked: boolean;
  // Spotlight filed it to fix a pattern, at the station the line names for maintenance.
  readonly maintenance: boolean;
  // The station it was filed or created at.
  readonly originStationId: StationId | null;
}

export const HAND_MOVE_DENIALS = [
  'out-of-completed',
  'between-work-stations',
  'on-hold',
  'blocked',
] as const satisfies readonly (MoveDenial | 'on-hold' | 'blocked')[];

export type HandMoveDenial = (typeof HAND_MOVE_DENIALS)[number];

export interface HandMove {
  readonly to: Station;
  readonly denial: HandMoveDenial | null;
  readonly skips: readonly Station[];
  readonly sendsBack: boolean;
  // A person moves a maintenance task to a work station that its station does not pass to.
  readonly reroutes: boolean;
}

type EndsHold = (hold: HeldFor) => boolean;

export const mayWaitAt = (station: Station): boolean => station.isBacklog;

export const blockedMoveTo = (
  task: { readonly blocked: boolean },
  to: Station,
): boolean => task.blocked && !to.isBacklog && !to.isCompleted;

/**
 * Runs move a task between work stations, so that a task follows the line's routes. A maintenance task did not come
 * down those routes: Spotlight filed it at the station the line names for maintenance, which may turn out unable to
 * take it, as when its prompt only does one narrow job. While it is still at that station, a person may move it to any
 * work station that runs an agent. Once it has moved on, it follows the routes like any task, so that a fix that
 * reached review is not taken past it by hand.
 */
const reroutes = (
  task: HandMovedTask,
  line: LineMap,
  from: Station,
  to: Station,
): boolean =>
  task.maintenance &&
  task.originStationId !== null &&
  task.originStationId.equals(from.id) &&
  line.moveDenial(from, to) === 'between-work-stations' &&
  to.isAgentStation &&
  to.harness !== null;

const denialBetween = (
  task: HandMovedTask,
  line: LineMap,
  from: Station,
  to: Station,
  endsHold: EndsHold,
): HandMoveDenial | null => {
  if (from.id.equals(to.id)) {
    return null;
  }
  if (task.hold && !endsHold(task.hold)) {
    return 'on-hold';
  }
  if (blockedMoveTo(task, to)) {
    return 'blocked';
  }
  if (SendBack.allows(task, line, to)) {
    return null;
  }

  const denial = line.moveDenial(from, to);

  if (
    denial === 'between-work-stations' &&
    (PassOn.allows({ ...task, onHold: task.hold !== null }, line, to) ||
      reroutes(task, line, from, to))
  ) {
    return null;
  }
  return denial;
};

export const HandMoves = {
  denial(
    task: HandMovedTask,
    line: LineMap,
    to: Station,
    mover: UserId,
  ): HandMoveDenial | null {
    const from = line.stationAt(task.stationId);

    if (!from) {
      throw new UnknownStationError(task.stationId.value);
    }

    return denialBetween(task, line, from, to, (hold) =>
      HoldRights.endableBy(hold, mover),
    );
  },

  of(
    task: HandMovedTask,
    line: LineMap | null,
    viewer: HoldViewer,
  ): readonly HandMove[] {
    const from = line?.stationAt(task.stationId) ?? null;

    if (!line || !from) {
      return [];
    }

    return line.stations.map((to) => {
      const denial = denialBetween(task, line, from, to, (hold) =>
        HoldRights.ends(hold, viewer),
      );

      const sendsBack = denial === null && SendBack.allows(task, line, to);

      return {
        to,
        denial,
        skips: denial ? [] : line.skips(from, to),
        sendsBack,
        reroutes:
          denial === null &&
          !sendsBack &&
          !PassOn.allows({ ...task, onHold: task.hold !== null }, line, to) &&
          reroutes(task, line, from, to),
      };
    });
  },
};

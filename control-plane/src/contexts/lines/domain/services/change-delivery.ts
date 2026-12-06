import type { Station } from '@lines/domain/entities/station.entity';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';

// A station with this tool lands its task's change as a pull request.
const PULL_REQUEST_TOOL = Tool.of('pull-request');

/**
 * How a task at a work station can end in a pull request: the station opens one itself, a station it passes to (at
 * any depth) opens it once the station's agent passes the task on, or no station on its way can open one.
 */
export type ChangeDelivery =
  | { readonly kind: 'opens' }
  | { readonly kind: 'passes-on'; readonly opener: Station }
  | { readonly kind: 'never' };

export const opensPullRequests = (station: Station): boolean =>
  station.kind === 'work' &&
  station.tools.some((each) => each.equals(PULL_REQUEST_TOOL));

export const changeDeliveryOf = (
  stations: readonly Station[],
  from: Station,
): ChangeDelivery => {
  if (opensPullRequests(from)) {
    return { kind: 'opens' };
  }

  const byId = new Map(stations.map((each) => [each.id.value, each]));
  const seen = new Set([from.id.value]);
  const queue: Station[] = [from];

  for (let at = queue.shift(); at !== undefined; at = queue.shift()) {
    for (const to of at.routes.stations) {
      const next = byId.get(to.value);

      if (!next || seen.has(to.value)) {
        continue;
      }

      if (opensPullRequests(next)) {
        return { kind: 'passes-on', opener: next };
      }

      seen.add(to.value);
      queue.push(next);
    }
  }

  return { kind: 'never' };
};

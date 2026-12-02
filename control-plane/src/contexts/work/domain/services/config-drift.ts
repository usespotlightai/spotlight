import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import type { StationConfigParts } from '@work/domain/value-objects/station-config.vo';

export type DriftedPart = 'image' | 'setup' | 'prompt';

export type RanOn = Pick<
  StationConfigParts,
  'image' | 'repositories' | 'prompt'
>;

const setupsOf = (
  repositories: RanOn['repositories'],
): ReadonlyMap<string, string | null> =>
  new Map(repositories.map((each) => [each.name, each.setup]));

const sameSetups = (
  was: ReadonlyMap<string, string | null>,
  now: ReadonlyMap<string, string | null>,
): boolean =>
  was.size === now.size &&
  [...was].every(([name, setup]) => now.has(name) && now.get(name) === setup);

// What of the line's configuration changed since a run started on it, so the person knows answering continues the old run.
export const ConfigDrift = {
  since(ranOn: RanOn, line: LineMap, stationId: StationId): DriftedPart[] {
    const station = line.stationAt(stationId);

    if (!station) {
      return [];
    }

    const now = setupsOf(
      line.repositories.entries.map((each) => ({
        name: each.repository.name,
        setup: each.setup,
      })),
    );

    return [
      ...((ranOn.image ?? null) === (line.image?.value ?? null)
        ? []
        : (['image'] as const)),
      ...(sameSetups(setupsOf(ranOn.repositories), now)
        ? []
        : (['setup'] as const)),
      ...((ranOn.prompt ?? null) === station.agentPrompt
        ? []
        : (['prompt'] as const)),
    ];
  },
};

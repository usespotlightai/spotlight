import { sameField } from '@replays/domain/services/field-comparison';
import type { StationBlock } from '@replays/domain/value-objects/station-block.vo';

// The change a config pull request proposes: the station block it was proved on, and the one it writes.
export interface ProvedChange {
  readonly from: StationBlock;
  readonly to: StationBlock;
}

const LOOSELY = { emptyIsUnset: true } as const;

// The fields the change writes whose live value is no longer the one it was proved on: none while the live config keeps them, or already took the change. A field it leaves alone does not count, however the live config changed it. Null when the blocks show no field it writes.
export const movedFields = (
  change: ProvedChange,
  live: StationBlock,
): readonly string[] | null => {
  const from = change.from.value;
  const to = change.to.value;
  const now = live.value;
  const written = [...new Set([...Object.keys(from), ...Object.keys(to)])]
    .filter((field) => !sameField(from[field], to[field], LOOSELY))
    .sort();

  if (written.length === 0) {
    return null;
  }

  return written.every((field) => sameField(now[field], to[field], LOOSELY))
    ? []
    : written.filter((field) => !sameField(now[field], from[field], LOOSELY));
};

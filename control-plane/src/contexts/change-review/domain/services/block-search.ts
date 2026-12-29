import { itemAt } from '@shared-kernel/domain/item-at';

const SAMPLE = 16;

const ALIGNED_FROM = 2 * SAMPLE - 1;

/**
 * Finds the one place whose text holds a block. An index of evenly spaced samples of each text
 * leaves out most places, because a block of ALIGNED_FROM characters always covers a whole sample.
 */
export const soleHolderIn = <T extends { readonly text: string }>(
  places: readonly T[],
): ((block: string, except: T) => T | null) => {
  const sampled = new Map<string, T[]>();

  for (const place of places) {
    for (let at = 0; at + SAMPLE <= place.text.length; at += SAMPLE) {
      const sample = place.text.slice(at, at + SAMPLE);
      const holders = sampled.get(sample);

      if (!holders) {
        sampled.set(sample, [place]);
      } else if (itemAt(holders, holders.length - 1) !== place) {
        holders.push(place);
      }
    }
  }

  const likely = (block: string): Iterable<T> =>
    block.length < ALIGNED_FROM
      ? places
      : new Set(
          Array.from(
            { length: SAMPLE },
            (_, at) => sampled.get(block.slice(at, at + SAMPLE)) ?? [],
          ).flat(),
        );

  return (block, except) => {
    let sole: T | null = null;

    for (const place of likely(block)) {
      if (place !== except && place.text.includes(block)) {
        if (sole) {
          return null;
        }
        sole = place;
      }
    }

    return sole;
  };
};

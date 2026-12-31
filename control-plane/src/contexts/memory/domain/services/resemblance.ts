/** The words that carry the meaning of a text, each in its base form. */
export type MeaningfulWords = ReadonlySet<string>;

const ENOUGH_IN_COMMON = 2;
const ENOUGH_OF_THE_SHORTER = 0.5;

const inCommon = (one: MeaningfulWords, other: MeaningfulWords): number =>
  [...one].filter((word) => other.has(word)).length;

/**
 * Whether two memories are about the same, by their words. It cannot tell the same from the opposite, so whoever
 * proposes the second one says which it is.
 */
export const Resemblance = {
  alike: (one: MeaningfulWords, other: MeaningfulWords): boolean => {
    const shorter = Math.min(one.size, other.size);
    const common = inCommon(one, other);

    return (
      common > 0 &&
      common >= Math.min(ENOUGH_IN_COMMON, shorter) &&
      common >= shorter * ENOUGH_OF_THE_SHORTER
    );
  },

  inTheSameWords: (one: MeaningfulWords, other: MeaningfulWords): boolean =>
    one.size > 0 &&
    one.size === other.size &&
    inCommon(one, other) === one.size,
};

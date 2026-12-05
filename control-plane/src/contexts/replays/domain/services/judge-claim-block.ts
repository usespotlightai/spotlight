import { isBlock } from '@replays/domain/value-objects/block-shape';
import { StationBlock } from '@replays/domain/value-objects/station-block.vo';

// The station block with its judge checking these claims, these of them must-hold, at the same pass threshold.
export const withClaims = (
  block: StationBlock,
  claims: readonly string[],
  mustHold: readonly string[],
): StationBlock => {
  const station = block.value;
  const { mustHold: _was, ...judge } = isBlock(station.judge)
    ? station.judge
    : {};

  return StationBlock.of({
    ...station,
    judge: {
      ...judge,
      claims: [...claims],
      ...(mustHold.length > 0 ? { mustHold: [...mustHold] } : {}),
    },
  });
};

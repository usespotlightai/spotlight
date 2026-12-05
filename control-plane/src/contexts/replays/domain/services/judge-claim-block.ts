import { isBlock } from '@replays/domain/value-objects/block-shape';
import { StationBlock } from '@replays/domain/value-objects/station-block.vo';

// The station block with its judge checking these claims, at the same pass threshold.
export const withClaims = (
  block: StationBlock,
  claims: readonly string[],
): StationBlock => {
  const station = block.value;
  const judge = isBlock(station.judge) ? station.judge : {};

  return StationBlock.of({
    ...station,
    judge: { ...judge, claims: [...claims] },
  });
};

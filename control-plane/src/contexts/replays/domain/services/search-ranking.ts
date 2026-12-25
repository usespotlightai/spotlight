import type { CostComparison } from '@replays/domain/services/cost-comparison';
import type { GainSignificance } from '@replays/domain/services/gain-estimate';
import type { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import type { SearchObjective } from '@replays/domain/value-objects/search-objective';

export interface RankedPoint {
  readonly candidateId: CandidateId;
  readonly seed: boolean;
  readonly searchScore: number | null;
  readonly heldOutScore: number | null;
  readonly searchedSignificance: GainSignificance | null;
  readonly heldOutSignificance: GainSignificance | null;
  readonly comparableCost: number | null;
}

const costOf = (point: RankedPoint): number =>
  point.comparableCost ?? Number.POSITIVE_INFINITY;

const cheaper = (one: RankedPoint, other: RankedPoint): number =>
  costOf(one) - costOf(other) || 0;

const inIdOrder = (one: RankedPoint, other: RankedPoint): number =>
  one.candidateId.value < other.candidateId.value
    ? -1
    : one.candidateId.value > other.candidateId.value
      ? 1
      : 0;

export const isSuccess = (
  significance: GainSignificance | null,
  seed: boolean,
): boolean => seed || (significance !== null && significance !== 'worse');

export const isCheaper = (costs: CostComparison | null): boolean =>
  costs !== null && costs.candidate < costs.baseline;

export const isCheaperAtParity = (
  significance: GainSignificance | null,
  costs: CostComparison | null,
): boolean => isSuccess(significance, false) && isCheaper(costs);

export const rankedOf = <Point extends RankedPoint>(
  points: readonly Point[],
  objective: SearchObjective,
): readonly Point[] => {
  const heldOut = points.some(
    (each) => !each.seed && each.heldOutScore !== null,
  );
  const scoreOf = (each: Point): number | null =>
    heldOut ? each.heldOutScore : each.searchScore;
  const significanceOf = (each: Point): GainSignificance | null =>
    heldOut ? each.heldOutSignificance : each.searchedSignificance;
  const better = (one: Point, other: Point): number =>
    (scoreOf(other) ?? 0) - (scoreOf(one) ?? 0);
  const scored = points.filter((each) => scoreOf(each) !== null);

  return objective === 'cost'
    ? scored
        .filter((each) => isSuccess(significanceOf(each), each.seed))
        .sort(
          (one, other) =>
            cheaper(one, other) || better(one, other) || inIdOrder(one, other),
        )
    : scored.sort(
        (one, other) =>
          better(one, other) || cheaper(one, other) || inIdOrder(one, other),
      );
};

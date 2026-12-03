import type {
  CandidateProof,
  CatastropheBound,
  PatternGate,
} from '@replays/domain/value-objects/candidate-proof';

const plural = (count: number, one: string, many = `${one}s`): string =>
  `${count} ${count === 1 ? one : many}`;

const pOf = (value: number): string =>
  value < 0.001 ? '< 0.001' : `= ${value.toFixed(3)}`;

const shareOf = (value: number): string => value.toFixed(2);

const pointsOf = (value: number): number => Math.round(value * 100);

const patternOf = (gate: PatternGate): string => {
  const alpha =
    gate.candidates > 1
      ? `α = 0.05 / ${gate.candidates} = ${gate.alpha.toFixed(3)}`
      : `α = ${gate.alpha.toFixed(2)}`;

  return `Gate (a), the pattern on the held-out tasks: ${plural(gate.wins, 'win')}, ${plural(gate.losses, 'loss', 'losses')}, ${plural(gate.ties, 'tie')}; one-sided sign test p ${pOf(gate.pValue)} against ${alpha}: ${gate.passes ? 'passed' : 'not passed'}.`;
};

const fittedOf = (gate: PatternGate): string | null =>
  gate.fitted && gate.searchedDrop !== null && gate.heldOutDrop !== null
    ? `The pattern dropped by ${pointsOf(gate.searchedDrop)} points on the searched tasks but by ${pointsOf(gate.heldOutDrop)} on the held-out tasks, less than half: it may fit the tasks its proposer saw.`
    : null;

const VERDICTS: Readonly<Record<CatastropheBound['verdict'], string>> = {
  held: 'held',
  broken: 'broken',
  underpowered: 'too few tasks to tell',
};

const controlOf = (bound: CatastropheBound): string => {
  const sized = `margin ${shareOf(bound.margin)}, needs ${plural(bound.needed, 'task')} at an A/A discordance of ${shareOf(bound.discordance)}`;
  const measured =
    bound.loss === null
      ? 'no loss measured'
      : `loss ${shareOf(bound.loss)}, 95% upper bound ${bound.bound === null ? 'not measured' : shareOf(bound.bound)}`;

  return `Gate (b), success on ${plural(bound.tasks, 'control task')}: ${measured} (${sized}): ${VERDICTS[bound.verdict]}.`;
};

// The strict gate's statistics for a candidate, one sentence each.
export const proofLinesOf = (proof: CandidateProof): readonly string[] => [
  ...(proof.pattern
    ? [patternOf(proof.pattern), fittedOf(proof.pattern)].flatMap((each) =>
        each === null ? [] : [each],
      )
    : []),
  controlOf(proof.control),
];

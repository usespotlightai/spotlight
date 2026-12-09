import { isUnbounded } from '@replays/domain/services/catastrophe-bound';
import type {
  CandidateProof,
  CatastropheBound,
  PatternGate,
} from '@replays/domain/value-objects/candidate-proof';
import type { RegressionLimit } from '@replays/domain/value-objects/regression-limit';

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
  const tally = `${plural(gate.wins, 'win')}, ${plural(gate.losses, 'loss', 'losses')}, ${plural(gate.ties, 'tie')}`;
  const verdict = gate.passes ? 'passed' : 'not passed';

  const kind = gate.stationWide || !gate.bar ? 'held-out' : 'new';

  if (gate.bar?.kind === 'every-repeat') {
    const test = gate.passes
      ? `exact p ≤ ${gate.pValue.toFixed(3)} against ${alpha}`
      : `against ${alpha}`;

    return `Gate (a), the pattern on ${plural(gate.bar.tasks, `${kind} task`)}: ${tally}, a win being a task the live config showed it on in all ${gate.bar.repeats} replays and the change in none; ${test}: ${verdict}.`;
  }

  return `Gate (a), the pattern on the ${kind} tasks: ${tally}; one-sided sign test p ${pOf(gate.pValue)} against ${alpha}: ${verdict}.`;
};

// Which bar gate (a) used on new tasks, and why.
const barOf = (gate: PatternGate): string | null => {
  const { bar } = gate;

  if (gate.stationWide) {
    const why =
      'The live config showed the pattern on most replays of its own tasks and of the others, so it shows across the station: gate (a) counted every held-out task instead of waiting for new ones.';

    return bar?.kind === 'every-repeat'
      ? `${why} It showed on every replay of them, and the sign test cannot pass on ${plural(bar.tasks, 'task')}, so a task clean on all of its replays counts as a win on the smaller bar.`
      : why;
  }
  if (!bar) {
    return null;
  }
  if (bar.kind === 'every-repeat') {
    return `Spotlight asked for ${plural(bar.tasks, 'new task')} instead of ${bar.instead}: the live config showed the pattern on every replay of them, so the failure comes on every run and a task clean on all of its replays is a strong win. The bound adds the chance of passing the sign test on ${bar.instead} tasks that it stands in for.`;
  }
  if (bar.probed !== null) {
    return `Spotlight waited for ${plural(bar.tasks, 'new task')}: the live config was clean on a replay of the first ${plural(bar.probed, 'task')}, so the failure comes only on some runs and needs the sign test.`;
  }

  return `Spotlight used the sign test on ${plural(bar.tasks, 'new task')}, as the line asks: it had not seen the live config fail on every replay of fewer.`;
};

const fittedOf = (gate: PatternGate): string | null =>
  gate.fitted && gate.searchedDrop !== null && gate.heldOutDrop !== null
    ? `The pattern dropped by ${pointsOf(gate.searchedDrop)} points on the searched tasks but by ${pointsOf(gate.heldOutDrop)} on the held-out tasks, less than half: it may fit the tasks its proposer saw.`
    : null;

const VERDICTS: Readonly<Record<CatastropheBound['verdict'], string>> = {
  held: 'held',
  broken: 'broken',
  underpowered: 'not enough held-out tasks to tell',
};

const controlOf = (bound: CatastropheBound): string => {
  const sized = `margin ${shareOf(bound.margin)}, needs ${plural(bound.needed, 'task')} at an ${bound.assumed ? 'assumed ' : ''}A/A discordance of ${shareOf(bound.discordance)}`;
  const measured =
    bound.loss === null
      ? 'no loss measured'
      : `loss ${shareOf(bound.loss)}, 95% upper bound ${bound.bound === null ? 'not measured' : shareOf(bound.bound)}`;

  const verdict = isUnbounded(bound)
    ? 'bound over the margin, too few tasks to tell for these losses'
    : VERDICTS[bound.verdict];

  return `Gate (b), success on ${plural(bound.tasks, 'control task')}: ${measured} (${sized}): ${verdict}.`;
};

// The regression limit the pick held it to; nothing for a pick from before it was recorded.
const regressionLimitOf = (
  limit: RegressionLimit | null | undefined,
): string | null => {
  if (limit === undefined) {
    return null;
  }
  if (limit === null) {
    return 'No regression limit applied: the station’s replay noise is not measured.';
  }

  return limit.kind === 'written'
    ? `Regression limit: ${plural(limit.max, 'task')}, as the line writes it.`
    : `Regression limit: ${plural(limit.max, 'task')} of ${limit.tasks}, what the station’s replay noise allows.`;
};

// The strict gate's statistics for a candidate, one sentence each.
export const proofLinesOf = (proof: CandidateProof): readonly string[] => [
  ...(proof.pattern
    ? [
        patternOf(proof.pattern),
        barOf(proof.pattern),
        fittedOf(proof.pattern),
      ].flatMap((each) => (each === null ? [] : [each]))
    : []),
  controlOf(proof.control),
  ...[regressionLimitOf(proof.regressionLimit)].flatMap((each) =>
    each === null ? [] : [each],
  ),
];

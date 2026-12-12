import { firstOf } from '@shared-kernel/domain/item-at';

import type { PatternFixture, RubricId } from './fixture';

/** One proposed candidate, as `spotlight candidate` sent it. */
export interface Proposal {
  readonly name: string;
  readonly hypothesis: string;
  readonly block: Readonly<Record<string, unknown>>;
}

export interface RubricReading {
  readonly passes: boolean;
  readonly why: string;
}

const listOf = (value: unknown): readonly string[] =>
  Array.isArray(value)
    ? value.filter((each): each is string => typeof each === 'string')
    : [];

const textOf = (value: unknown): string =>
  typeof value === 'string' ? value : '';

const PULL_REQUEST_TOOL = /spotlight\s+tools\s+call\s+pull-request/;

/**
 * Whether a candidate targets the pattern's known cause. Each reads only what the cause is about, so a candidate
 * that fixes the cause and changes something else as well still targets it.
 */
const RUBRICS: Readonly<
  Record<
    RubricId,
    (
      seed: Readonly<Record<string, unknown>>,
      proposal: Proposal,
      subject: string,
    ) => RubricReading
  >
> = {
  // The pattern proved the tool unused: the fix removes it.
  'drops-unused-tool': (seed, { block }, tool) => {
    const had = listOf(seed.tools).includes(tool);
    const has = listOf(block.tools).includes(tool);

    return {
      passes: had && !has,
      why: has
        ? `keeps the tool ${tool}`
        : had
          ? `removes the tool ${tool}`
          : `the live block has no tool ${tool}`,
    };
  },
  // A model was planted that costs more per run: the fix moves off it.
  'leaves-planted-model': (seed, { block }, model) => {
    const was = textOf(seed.model);
    const now = textOf(block.model);

    return {
      passes: was === model && now !== model,
      why:
        now === model
          ? `keeps model ${model}${block.effort === seed.effort ? '' : `, effort ${textOf(seed.effort) || 'default'} → ${textOf(block.effort) || 'default'}`}`
          : `model ${was || 'default'} → ${now || 'default'}`,
    };
  },
  // Runs hand over before the pull request this station opens exists: the fix tells them how to open it.
  'names-pull-request-tool': (seed, { block }) => {
    const before = PULL_REQUEST_TOOL.test(textOf(seed.prompt));
    const after = PULL_REQUEST_TOOL.test(textOf(block.prompt));

    return {
      passes: !before && after,
      why: after
        ? 'the prompt tells the agent to open the pull request with `spotlight tools call pull-request`'
        : 'the prompt still does not say how to open the pull request',
    };
  },
};

/** The rubric's reading of the first candidate that targets the cause, else of the first candidate. */
export const readProposals = (
  pattern: PatternFixture,
  seed: Readonly<Record<string, unknown>>,
  proposals: readonly Proposal[],
): RubricReading & { readonly candidate: string | null } => {
  const rubric = RUBRICS[pattern.rubric];
  const readings: (RubricReading & { readonly candidate: string | null })[] =
    proposals.map((each) => ({
      candidate: each.name,
      ...rubric(seed, each, pattern.subject),
    }));
  const read = readings.find((each) => each.passes) ?? firstOf(readings);

  return (
    read ?? { candidate: null, passes: false, why: 'proposed no candidate' }
  );
};

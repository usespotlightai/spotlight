import { InvalidCandidateError } from '@replays/domain/exceptions/invalid-candidate.error';
import { unsearchableChanges } from '@replays/domain/services/searchable-changes';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import { Hypothesis } from '@replays/domain/value-objects/hypothesis.vo';
import type { StationBlock } from '@replays/domain/value-objects/station-block.vo';
import type { StationHashes } from '@replays/domain/value-objects/station-hashes.vo';
import { ConfigurationProblem } from '@shared-kernel/domain/value-objects/configuration-problem.vo';
import { FieldPath } from '@shared-kernel/domain/value-objects/field-path.vo';

export type ProposedBlock =
  | {
      readonly ok: true;
      readonly block: StationBlock;
      readonly hashes: StationHashes;
      readonly liveHashes: StationHashes;
    }
  | { readonly ok: false; readonly problems: readonly ConfigurationProblem[] };

export type SearchedProposal =
  | {
      readonly ok: true;
      readonly name: CandidateName;
      readonly hypothesis: Hypothesis;
    }
  | { readonly ok: false; readonly problems: readonly ConfigurationProblem[] };

type Parsed<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly problem: ConfigurationProblem };

export interface SearchSeedConfig {
  readonly block: StationBlock;
  readonly hashes: StationHashes;
}

// A candidate that runs as the live config or the search's seed does would only measure that config again.
export const changesNothing = (
  proposed: Extract<ProposedBlock, { ok: true }>,
  seed: SearchSeedConfig,
): boolean =>
  proposed.hashes.runsAs(proposed.liveHashes) ||
  proposed.hashes.runsAs(seed.hashes);

const UNCHANGED = ConfigurationProblem.of({
  path: '',
  at: FieldPath.of(['station']),
  reason:
    'changes nothing the station runs with: it runs as the live config does, so replaying it would only measure the live config again. Change the prompt, harness, model, effort, profile, skills, tools, decisions or memories',
});

export const nameProblem = (reason: string): ConfigurationProblem =>
  ConfigurationProblem.of({ path: '', at: FieldPath.of(['name']), reason });

const parsed = <T>(field: string, made: () => T): Parsed<T> => {
  try {
    return { ok: true, value: made() };
  } catch (error) {
    if (error instanceof InvalidCandidateError) {
      return {
        ok: false,
        problem: ConfigurationProblem.of({
          path: '',
          at: FieldPath.of([field]),
          reason: error.reason,
        }),
      };
    }
    throw error;
  }
};

const searchedOf = (
  input: { readonly name: string; readonly hypothesis: string },
  changeProblems: readonly ConfigurationProblem[],
): SearchedProposal => {
  const name = parsed('name', () => CandidateName.searched(input.name));
  const hypothesis = parsed('hypothesis', () =>
    Hypothesis.of(input.hypothesis),
  );
  const problems = [
    ...(name.ok ? [] : [name.problem]),
    ...(hypothesis.ok ? [] : [hypothesis.problem]),
    ...changeProblems,
  ];

  return name.ok && hypothesis.ok && problems.length === 0
    ? { ok: true, name: name.value, hypothesis: hypothesis.value }
    : { ok: false, problems };
};

// The name and hypothesis of an ask, which proposes no change of its own.
export const searchedAskOf = (input: {
  readonly name: string;
  readonly hypothesis: string;
}): SearchedProposal => searchedOf(input, []);

export const searchedProposalOf = (input: {
  readonly name: string;
  readonly hypothesis: string;
  readonly seed: SearchSeedConfig;
  readonly proposed: ProposedBlock;
}): SearchedProposal =>
  searchedOf(input, [
    ...(input.proposed.ok
      ? unsearchableChanges(input.seed.block, input.proposed.block)
      : input.proposed.problems),
    ...(input.proposed.ok && changesNothing(input.proposed, input.seed)
      ? [UNCHANGED]
      : []),
  ]);

import { InvalidCandidateError } from '@replays/domain/exceptions/invalid-candidate.error';
import { unsearchableChanges } from '@replays/domain/services/searchable-changes';
import type { StationChangeTestMode } from '@replays/domain/services/station-change-test';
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
const changesNothing = (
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

export type SearchedRequest =
  | (Extract<SearchedProposal, { ok: true }> & {
      readonly kind: 'proposal' | 'ask';
    })
  | Extract<SearchedProposal, { ok: false }>;

// A search request that changes nothing is an ask: its hypothesis goes to the search agent as a problem to fix, and no candidate is made of it.
export const searchedRequestOf = (input: {
  readonly mode: StationChangeTestMode;
  readonly name: string;
  readonly hypothesis: string;
  readonly seed: SearchSeedConfig;
  readonly proposed: ProposedBlock;
}): SearchedRequest => {
  const asks =
    input.mode === 'search' &&
    input.proposed.ok &&
    changesNothing(input.proposed, input.seed);
  const searched = asks ? searchedOf(input, []) : searchedProposalOf(input);

  return searched.ok
    ? { ...searched, kind: asks ? 'ask' : 'proposal' }
    : searched;
};

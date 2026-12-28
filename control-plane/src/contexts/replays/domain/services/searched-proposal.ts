import { InvalidCandidateError } from '@replays/domain/exceptions/invalid-candidate.error';
import {
  hidingFindingsOf,
  hidingProblemsOf,
  keptFindings,
} from '@replays/domain/services/hiding-checks';
import { unsearchableChanges } from '@replays/domain/services/searchable-changes';
import type { StationChangeTestMode } from '@replays/domain/services/station-change-test';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import type {
  HidingFinding,
  KeptFinding,
} from '@replays/domain/value-objects/hiding-finding';
import { Hypothesis } from '@replays/domain/value-objects/hypothesis.vo';
import type { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
import type { StationBlock } from '@replays/domain/value-objects/station-block.vo';
import type { StationChange } from '@replays/domain/value-objects/station-changes.vo';
import type { StationHashes } from '@replays/domain/value-objects/station-hashes.vo';
import type { UnusedPart } from '@replays/domain/value-objects/unused-part';
import { ConfigurationProblem } from '@shared-kernel/domain/value-objects/configuration-problem.vo';
import { FieldPath } from '@shared-kernel/domain/value-objects/field-path.vo';
import {
  changeableRunFields,
  type SearchableField,
} from '@shared-kernel/domain/value-objects/searchable-field';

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
      readonly hiding: readonly KeptFinding[];
    }
  | { readonly ok: false; readonly problems: readonly ConfigurationProblem[] };

type Parsed<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly problem: ConfigurationProblem };

export interface SearchSeedConfig {
  readonly block: StationBlock;
  readonly hashes: StationHashes;
}

const eitherOf = (fields: readonly string[]): string =>
  fields.length > 1
    ? `${fields.slice(0, -1).join(', ')} or ${fields.slice(-1).join('')}`
    : fields.join('');

const changesNothing = (
  proposed: Extract<ProposedBlock, { ok: true }>,
  seed: SearchSeedConfig,
): boolean =>
  proposed.hashes.runsAs(proposed.liveHashes) ||
  proposed.hashes.runsAs(seed.hashes);

const unchanged = (keep: readonly SearchableField[]): ConfigurationProblem =>
  ConfigurationProblem.of({
    path: '',
    at: FieldPath.of(['station']),
    reason: `changes nothing the station runs with: it runs as the live config does, so replaying it would only measure the live config again. Change the ${eitherOf(changeableRunFields(keep))}`,
  });

const NOT_LOW_RISK = ConfigurationProblem.of({
  path: '',
  at: FieldPath.of(['station']),
  reason:
    "changes more than the unused skills or tools: replays here don't track live work, so only removing those is tried",
});

// Where replays do not track live work, the search tries only a low-risk change (R11-P2-61).
const lowRiskProblems = (
  aimed: AimedProposal | undefined,
): readonly ConfigurationProblem[] =>
  aimed?.aim.replaysUntrusted === true && !aimed.aim.isLowRisk(aimed.changes)
    ? [NOT_LOW_RISK]
    : [];

// A search down the cost ladder tries only its rungs (R11-P2-75).
const ladderProblems = (
  aimed: AimedProposal | undefined,
): readonly ConfigurationProblem[] =>
  aimed?.aim.stepsDownTheLadder === true &&
  !aimed.aim.isRung(aimed.changes, aimed.rung ?? '')
    ? [
        ConfigurationProblem.of({
          path: '',
          at: FieldPath.of(['station', 'model']),
          reason:
            aimed.rung === null || aimed.rung === undefined
              ? `proposes more candidates than the ladder has: this search tries only ${aimed.aim.ladder.join(', ')}`
              : `changes more than the model, or not to ${aimed.rung}: this search tries ${aimed.aim.ladder.join(', ')} in that order, one candidate each`,
        }),
      ]
    : [];

// The aim of a search whose replays may not track live work, and what a proposal changes from the seed.
interface AimedProposal {
  readonly aim: PatternAim;
  readonly changes: readonly StationChange[];
  // The model the next candidate of a search down the cost ladder must try.
  readonly rung?: string | null;
}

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
  hiding: readonly HidingFinding[] = [],
): SearchedProposal => {
  const name = parsed('name', () => CandidateName.searched(input.name));
  const hypothesis = parsed('hypothesis', () =>
    Hypothesis.of(input.hypothesis),
  );
  const problems = [
    ...(name.ok ? [] : [name.problem]),
    ...(hypothesis.ok ? [] : [hypothesis.problem]),
    ...changeProblems,
    ...hidingProblemsOf(hiding),
  ];

  return name.ok && hypothesis.ok && problems.length === 0
    ? {
        ok: true,
        name: name.value,
        hypothesis: hypothesis.value,
        hiding: keptFindings(hiding),
      }
    : { ok: false, problems };
};

export const searchedProposalOf = (input: {
  readonly name: string;
  readonly hypothesis: string;
  readonly seed: SearchSeedConfig;
  readonly proposed: ProposedBlock;
  // What the search was asked to fix, such as a pattern Spotlight found.
  readonly askedAbout: readonly string[];
  // The skills and tools the pattern proved unused, which the fix may remove.
  readonly removable?: readonly UnusedPart[];
  readonly aimed?: AimedProposal;
  // The fields the search leaves as they are.
  readonly keep: readonly SearchableField[];
}): SearchedProposal =>
  searchedOf(
    input,
    [
      ...(input.proposed.ok
        ? unsearchableChanges(
            input.seed.block,
            input.proposed.block,
            input.keep,
          )
        : input.proposed.problems),
      ...(input.proposed.ok && changesNothing(input.proposed, input.seed)
        ? [unchanged(input.keep)]
        : []),
      ...(input.proposed.ok ? lowRiskProblems(input.aimed) : []),
      ...(input.proposed.ok ? ladderProblems(input.aimed) : []),
    ],
    input.proposed.ok
      ? hidingFindingsOf({
          seed: input.seed.block,
          candidate: input.proposed.block,
          hypothesis: input.hypothesis,
          askedAbout: input.askedAbout,
          removable: input.removable ?? [],
        })
      : [],
  );

type Searched = Extract<SearchedProposal, { ok: true }>;

export type SearchedRequest<Requester> =
  | (Searched & { readonly kind: 'proposal'; readonly requester: Requester })
  | (Searched & {
      readonly kind: 'ask';
      readonly requester: Requester | null;
    })
  | Extract<SearchedProposal, { ok: false }>;

const PROPOSED_BY_SPOTLIGHT = ConfigurationProblem.of({
  path: '',
  at: FieldPath.of(['station']),
  reason:
    'changes the config, and only a person proposes a change: Spotlight only asks a search to fix a pattern',
});

// A search request that changes nothing is an ask for the search agent, not a candidate. Spotlight (no requester) only asks.
export const searchedRequestOf = <Requester>(input: {
  readonly mode: StationChangeTestMode;
  readonly name: string;
  readonly hypothesis: string;
  readonly seed: SearchSeedConfig;
  readonly proposed: ProposedBlock;
  readonly askedAbout: readonly string[];
  readonly requester: Requester | null;
  readonly keep: readonly SearchableField[];
}): SearchedRequest<Requester> => {
  const asks =
    input.mode === 'search' &&
    input.proposed.ok &&
    changesNothing(input.proposed, input.seed);

  if (asks) {
    const searched = searchedOf(input, []);

    return searched.ok
      ? { ...searched, kind: 'ask', requester: input.requester }
      : searched;
  }

  const searched = searchedProposalOf(input);

  if (!searched.ok) {
    return searched;
  }

  return input.requester === null
    ? { ok: false, problems: [PROPOSED_BY_SPOTLIGHT] }
    : { ...searched, kind: 'proposal', requester: input.requester };
};

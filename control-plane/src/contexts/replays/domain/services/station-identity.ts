import { CandidateScoring } from '@replays/domain/value-objects/candidate-scoring.vo';
import { JUDGE_IDENTITY } from '@replays/domain/value-objects/judge-model';
import { RubricVersion } from '@replays/domain/value-objects/rubric-version.vo';
import { StationHashes } from '@replays/domain/value-objects/station-hashes.vo';
import { JudgeCriteria } from '@shared-kernel/domain/value-objects/judge-criteria.vo';

export interface StationIdentityFacts {
  readonly fingerprint: string;
  readonly handoverWords: readonly string[];
  readonly ends: boolean;
  readonly check: string | null;
  readonly diffs: boolean;
  readonly judge: {
    readonly claims: readonly string[];
    readonly passThreshold: number;
    readonly mustHold: readonly string[];
  } | null;
  readonly rubricHash: string | null;
  readonly trialTools: readonly string[];
}

export type Sha256 = (text: string) => string;

export const stationHashesOf = (
  facts: StationIdentityFacts,
  sha256: Sha256,
): StationHashes => {
  const behaviour = sha256(
    JSON.stringify({
      fingerprint: facts.fingerprint,
      options: facts.handoverWords,
      ends: facts.ends,
      trialTools: facts.trialTools,
    }),
  );

  return StationHashes.of({
    behaviour,
    scoring: sha256(
      JSON.stringify({
        behaviour,
        check: facts.check,
        diffs: facts.diffs,
        judge: facts.rubricHash,
        judgedBy: JUDGE_IDENTITY,
      }),
    ),
  });
};

// The rubric as replays judge it: the station's rubric and the model that judges it, so a reading judged by another model never counts for it.
export const candidateScoringOf = (
  facts: StationIdentityFacts,
  sha256: Sha256,
): CandidateScoring =>
  CandidateScoring.of({
    checksChanges: facts.diffs && facts.check !== null,
    judge: JudgeCriteria.of(facts.judge ?? { claims: [] }),
    rubricVersion: RubricVersion.optional(
      facts.rubricHash === null
        ? null
        : sha256(
            JSON.stringify({
              rubric: facts.rubricHash,
              judgedBy: JUDGE_IDENTITY,
            }),
          ),
    ),
  });

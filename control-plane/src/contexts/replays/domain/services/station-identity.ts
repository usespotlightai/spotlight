import { CandidateScoring } from '@replays/domain/value-objects/candidate-scoring.vo';
import { RubricVersion } from '@replays/domain/value-objects/rubric-version.vo';
import { StationHashes } from '@replays/domain/value-objects/station-hashes.vo';
import type { TeamJudge } from '@replays/domain/value-objects/team-judge.vo';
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

// judge: the team's judge, or null where the team set none; a changed judge changes the scoring hash, so readings go stale.
export const stationHashesOf = (
  facts: StationIdentityFacts,
  judge: TeamJudge | null,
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
        judgedBy: judge?.identity ?? null,
      }),
    ),
  });
};

// The rubric as replays judge it: the station's rubric and the model that judges it, so a reading judged by another model never counts for it.
export const candidateScoringOf = (
  facts: StationIdentityFacts,
  judge: TeamJudge | null,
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
              judgedBy: judge?.identity ?? null,
            }),
          ),
    ),
  });

import type { TeamJudgeResourceDto } from '@configuration/application/dto/team-judge-resource.dto';
import type { TeamJudge } from '@configuration/domain/aggregates/team-judge.aggregate';
import type { TeamJudgeField } from '@configuration/domain/exceptions/invalid-team-judge.error';
import { JudgeChoice } from '@configuration/domain/value-objects/judge-choice.vo';
import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';
import { ConfigurationProblem } from '@shared-kernel/domain/value-objects/configuration-problem.vo';
import { Effort } from '@shared-kernel/domain/value-objects/effort.vo';
import { FieldPath } from '@shared-kernel/domain/value-objects/field-path.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { HarnessModel } from '@shared-kernel/domain/value-objects/harness-model.vo';
import { ProfileKey } from '@shared-kernel/domain/value-objects/profile-key.vo';

const TEAM_JUDGE = 'team-judge';

const FIELDS: readonly TeamJudgeField[] = [
  'harness',
  'profile',
  'model',
  'effort',
];

export type ParsedJudge =
  | { readonly ok: true; readonly choice: JudgeChoice }
  | { readonly ok: false; readonly problems: readonly ConfigurationProblem[] };

export const judgeProblem = (
  field: TeamJudgeField | null,
  reason: string,
): ConfigurationProblem =>
  ConfigurationProblem.of({
    path: TEAM_JUDGE,
    at: field === null ? FieldPath.root() : FieldPath.of([field]),
    reason,
  });

const isRecord = (raw: unknown): raw is Readonly<Record<string, unknown>> =>
  typeof raw === 'object' && raw !== null && !Array.isArray(raw);

const made = <T>(
  field: TeamJudgeField,
  raw: unknown,
  make: (text: string) => T,
): T | ConfigurationProblem => {
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    return judgeProblem(field, `Set ${field}.`);
  }

  try {
    return make(raw);
  } catch (error) {
    if (error instanceof DomainError) {
      return judgeProblem(field, error.message);
    }

    throw error;
  }
};

export const TeamJudgeMapper = {
  // The judge's harness, profile, model and effort: each required, since Spotlight gives a judge no default.
  parse(definition: unknown): ParsedJudge {
    if (!isRecord(definition)) {
      return {
        ok: false,
        problems: [judgeProblem(null, 'Send the judge as a JSON object.')],
      };
    }

    const unknown = Object.keys(definition).filter(
      (each) => !FIELDS.some((field) => field === each),
    );
    const harness = made('harness', definition.harness, HarnessId.of);
    const profile = made('profile', definition.profile, ProfileKey.of);
    const model = made('model', definition.model, HarnessModel.of);
    const effort = made('effort', definition.effort, Effort.of);
    const problems = [
      ...unknown.map((each) =>
        ConfigurationProblem.of({
          path: TEAM_JUDGE,
          at: FieldPath.of([each]),
          reason: `A judge has no ${each}.`,
        }),
      ),
      ...[harness, profile, model, effort].filter(
        (each) => each instanceof ConfigurationProblem,
      ),
    ];

    if (
      problems.length > 0 ||
      harness instanceof ConfigurationProblem ||
      profile instanceof ConfigurationProblem ||
      model instanceof ConfigurationProblem ||
      effort instanceof ConfigurationProblem
    ) {
      return { ok: false, problems };
    }

    return {
      ok: true,
      choice: JudgeChoice.of({ harness, profile, model, effort }),
    };
  },

  toResource(judge: TeamJudge, teamKey: string): TeamJudgeResourceDto {
    return {
      id: judge.id.value,
      version: judge.version,
      address: teamKey,
      teamId: judge.teamId.value,
      harness: judge.choice.harness.value,
      profile: judge.choice.profile.value,
      model: judge.choice.model.value,
      effort: judge.choice.effort.value,
      warnings: [],
    };
  },
};

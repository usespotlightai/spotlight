/** The judge's harness profile as its sessions run with it: permissions, MCP servers, harness settings and secrets. */
export interface JudgeProfile {
  readonly key: string;
  readonly rules: readonly {
    readonly decision: 'allow' | 'ask' | 'deny';
    readonly kind: 'read' | 'edit' | 'execute';
    readonly pattern: string | null;
  }[];
  readonly mcpServers: readonly {
    readonly name: string;
    readonly command: string;
    readonly args: readonly string[];
    readonly env: Readonly<Record<string, string>>;
  }[];
  readonly native: Readonly<Record<string, unknown>>;
  readonly secrets: readonly string[];
  readonly sandboxEnv: readonly {
    readonly variable: string;
    readonly secret: string;
  }[];
}

/** What every judging session of a team runs on, as the team set it in Terraform: Spotlight has no default judge. */
export class TeamJudge {
  private readonly kind = 'team-judge';

  private constructor(
    readonly harness: string,
    readonly profile: string,
    readonly model: string,
    readonly effort: string,
  ) {}

  static of(input: {
    harness: string;
    profile: string;
    model: string;
    effort: string;
  }): TeamJudge {
    return new TeamJudge(
      input.harness,
      input.profile,
      input.model,
      input.effort,
    );
  }

  // Who judges, as the scoring hash and rubric version take it, so readings judged by another judge never mix with these.
  get identity(): string {
    return JSON.stringify({
      harness: this.harness,
      model: this.model,
      effort: this.effort,
    });
  }

  get described(): string {
    return `Judged by ${this.model} (${this.effort}) on profile ${this.profile}.`;
  }
}

const SET_THE_JUDGE = "Set the team's judge in Terraform.";

/** The team's judge, and whether it can judge: unset, or set on a profile that is missing or cannot run, it cannot. */
export type JudgeReading =
  | {
      readonly status: 'set';
      readonly judge: TeamJudge;
      readonly profile: JudgeProfile;
    }
  | { readonly status: 'unset' }
  | {
      readonly status: 'unusable';
      readonly judge: TeamJudge;
      readonly reason: string;
    };

/** The judge a reading's hashes take: the one the team set, whether or not it can run now. */
export const judgeOf = (reading: JudgeReading): TeamJudge | null =>
  reading.status === 'unset' ? null : reading.judge;

/** Who judges the team's readings, or why judging is held, in one sentence. */
export const judgingSaid = (reading: JudgeReading): string =>
  reading.status === 'set'
    ? reading.judge.described
    : (heldBecause(reading) ?? SET_THE_JUDGE);

/** The judge and profile a session runs on, or null while judging is held. */
export const judgingWith = (
  reading: JudgeReading,
): { readonly judge: TeamJudge; readonly profile: JudgeProfile } | null =>
  reading.status === 'set'
    ? { judge: reading.judge, profile: reading.profile }
    : null;

/** Why judging is held for the team, in one sentence, or null when its judge can judge. */
export const heldBecause = (reading: JudgeReading): string | null => {
  switch (reading.status) {
    case 'set':
      return null;
    case 'unset':
      return SET_THE_JUDGE;
    case 'unusable':
      return reading.reason;
  }
};

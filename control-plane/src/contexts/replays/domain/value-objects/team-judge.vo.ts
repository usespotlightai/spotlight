import { JudgingHeldError } from '@replays/domain/exceptions/judging-held.error';
import type { JudgeRefusal } from '@replays/domain/value-objects/judge-refusal.vo';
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

/**
 * The profile a judging session runs with: its permission rules and harness settings, and nothing that acts beyond
 * the session. A judge reads untrusted run output, so it starts no MCP server and gets no secret, injected or in its
 * sandbox. The harness signs in with the workspace's own harness keys, which runs add to every run of the harness and
 * which are never profile secrets, so the judge keeps its model credential.
 */
export const judgingOnly = (profile: JudgeProfile): JudgeProfile => ({
  ...profile,
  mcpServers: [],
  secrets: [],
  sandboxEnv: [],
});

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

/** Which judge a session runs: its identity and the profile it runs with, so a changed profile is another judge's run. */
export const judgeStampOf = (judge: TeamJudge, profile: JudgeProfile): string =>
  JSON.stringify({ judge: judge.identity, profile });

const REFUSED =
  "Spotlight can't run this judge, so change its harness or profile in Terraform.";

// How long a refusal holds judging before the judge is tried again, so a fix in Spotlight itself is picked up within a day.
export const REFUSAL_HOLDS_MS = 24 * 60 * 60 * 1000;

/**
 * The reading as judging may use it: a set judge Spotlight refused to run as it is cannot judge until it changes, or
 * until the refusal is a day old and the judge is tried again.
 */
export const readingAfter = (
  reading: JudgeReading,
  refusal: JudgeRefusal | null,
  now: Date,
): JudgeReading =>
  reading.status === 'set' &&
  refusal !== null &&
  now.getTime() - refusal.at.getTime() < REFUSAL_HOLDS_MS &&
  refusal.stamp === judgeStampOf(reading.judge, reading.profile)
    ? { status: 'unusable', judge: reading.judge, reason: REFUSED }
    : reading;

/** Who judged a reading from before team judges: no team judge is it, so none of their verdicts count for it. */
export const JUDGED_BEFORE_TEAM_JUDGES = 'before-team-judges';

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

/** Who judges the team's readings, or why judging is held: exactly one of the two. */
export const judgeStatusOf = (
  reading: JudgeReading,
): { readonly judgedBy: string | null; readonly heldBecause: string | null } =>
  reading.status === 'set'
    ? { judgedBy: reading.judge.described, heldBecause: null }
    : { judgedBy: null, heldBecause: heldBecause(reading) };

/** The judge and profile a session runs on, or null while judging is held. */
export const judgingWith = (
  reading: JudgeReading,
): { readonly judge: TeamJudge; readonly profile: JudgeProfile } | null =>
  reading.status === 'set'
    ? { judge: reading.judge, profile: reading.profile }
    : null;

/** The judge to start work on that waits rather than refuses while judging is held: null holds the start. */
export const judgeIfSet = (reading: JudgeReading): TeamJudge | null =>
  reading.status === 'set' ? reading.judge : null;

/** The judge to start judged work on, refusing it while judging is held, so nothing is spent that cannot be judged. */
export const judgeToStart = (reading: JudgeReading): TeamJudge => {
  if (reading.status !== 'set') {
    throw new JudgingHeldError(heldBecause(reading) ?? SET_THE_JUDGE);
  }

  return reading.judge;
};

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

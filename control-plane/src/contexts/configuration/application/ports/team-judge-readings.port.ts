import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

export const TEAM_JUDGE_READINGS = Symbol('TEAM_JUDGE_READINGS');

/** The judge a team set in Terraform: the harness, its harness profile by key, the model and the effort. */
interface TeamJudgeSetting {
  readonly harness: string;
  readonly profile: string;
  readonly model: string;
  readonly effort: string;
}

/** The judge's harness profile as a run takes it: permissions, MCP servers, each harness's own settings and secrets. */
export interface JudgeProfileSettings {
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

/** The team's judge, if it set one, and why it cannot run where it cannot: Spotlight has no default judge. */
export type TeamJudgeReading =
  | {
      readonly status: 'set';
      readonly judge: TeamJudgeSetting;
      readonly profile: JudgeProfileSettings;
    }
  | { readonly status: 'unset' }
  | {
      readonly status: 'unusable';
      readonly judge: TeamJudgeSetting;
      readonly reason: string;
    };

export interface TeamJudgeReadingsPort {
  of(teamId: TeamId): Promise<TeamJudgeReading>;
}

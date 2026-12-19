import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const JUDGE_CHANGES = Symbol('INSIGHTS_JUDGE_CHANGES');

export const JUDGE_READING_SIDES = [
  'accepted',
  'sent-back',
  'discordance',
] as const;

type JudgeReadingSide = (typeof JUDGE_READING_SIDES)[number];

/** A re-judging reading of a judge change: before and after it, against the bar it is held to. */
export interface JudgeReading {
  readonly side: JudgeReadingSide;
  readonly before: number | null;
  readonly after: number | null;
  readonly bar: number;
  readonly atMost: boolean;
  readonly meets: boolean | null;
}

/** A merged change to a station's judge alone, applied to the line, with the re-judging that proved it as its result. */
export interface JudgeChange {
  readonly lineId: string;
  readonly stationId: string;
  readonly appliedAt: Date;
  readonly pullRequest: string | null;
  // False for claims a person took as Spotlight drafted them: nothing re-judged them before merge, so readings is empty.
  readonly proven: boolean;
  readonly readings: readonly JudgeReading[];
}

export interface JudgeChangesPort {
  appliedIn(scope: {
    readonly workspaceId: WorkspaceId;
    readonly teamId: TeamId;
    readonly from: Date;
    readonly to: Date;
  }): Promise<readonly JudgeChange[]>;
}

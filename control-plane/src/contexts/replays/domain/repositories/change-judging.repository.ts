import type { ChangeJudging } from '@replays/domain/aggregates/change-judging.aggregate';
import type { JudgingAttempt } from '@replays/domain/value-objects/judging-attempt';
import type { RunJudging } from '@replays/domain/value-objects/run-judging';
import type { SearchId } from '@replays/domain/value-objects/search-id.vo';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

export interface SecondJudgingOut {
  readonly runId: RunId;
  readonly searchId: SearchId | null;
}

export interface ChangeJudgingRepository {
  add(judging: ChangeJudging): Promise<void>;

  save(judging: ChangeJudging): Promise<void>;

  of(runId: RunId, attempt: JudgingAttempt): Promise<ChangeJudging | null>;

  /** The pending ones of these judgings. */
  pendingOf(judgings: readonly RunJudging[]): Promise<readonly ChangeJudging[]>;

  /** The second judgings of the runs of a line's replays asked for after that time whose verdict is still out, each with the search its replay is part of. */
  secondJudgingsOut(
    lineId: LineId,
    askedAfter: Date,
  ): Promise<readonly SecondJudgingOut[]>;

  ofTeam(teamId: TeamId): Promise<readonly ChangeJudging[]>;

  nextDueJob(now: Date): Promise<ChangeJudging | null>;
}

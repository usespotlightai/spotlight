import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import type { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { PatternSource } from '@maintenance/domain/value-objects/pattern-source';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { SearchWords } from '@shared-kernel/domain/value-objects/search-words.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const PATTERNS = Symbol('MAINTENANCE_PATTERNS');

export interface PatternRepository {
  find(id: PatternId): Promise<Pattern | null>;
  ofLine(lineId: LineId): Promise<Pattern[]>;
  ofLineLocked(lineId: LineId): Promise<Pattern[]>;
  withKey(
    lineId: LineId,
    source: PatternSource,
    key: string,
  ): Promise<Pattern | null>;
  // The pattern filed to the task, the lead of those filed together.
  fixedIn(taskId: TaskId): Promise<Pattern | null>;
  // Every pattern filed to the task, the lead first: linked patterns are filed together.
  allFixedIn(taskId: TaskId): Promise<Pattern[]>;
  withTask(taskId: TaskId): Promise<Pattern[]>;
  fixing(): Promise<Pattern[]>;
  filedToTasks(): Promise<Pattern[]>;
  // Patterns filed to a station search that still follow it: fixing, resolved once its config change merged since `since`, or waiting for the team after it ended since then, of one workspace.
  followingSearches(
    mergedSince: Date,
    workspaceId: WorkspaceId,
  ): Promise<Pattern[]>;
  // Patterns waiting for the team after their station search ended without a change since endedSince, which that search may take up again.
  afterEndedSearches(endedSince: Date): Promise<Pattern[]>;
  // Resolved patterns whose search's config change merged since mergedSince.
  resolvedBySearch(mergedSince: Date): Promise<Pattern[]>;
  // Patterns whose search's config change merged and has no before/after verdict yet.
  awaitingChangeVerdict(): Promise<Pattern[]>;
  add(pattern: Pattern): Promise<void>;
  save(pattern: Pattern): Promise<void>;
  ofTeam(teamId: TeamId): Promise<Pattern[]>;
  // The listed patterns of a team in a workspace whose summary holds each word
  // of the search, the latest seen first, at most `limit`.
  listedMatching(
    teamId: TeamId,
    workspaceId: WorkspaceId,
    search: SearchWords,
    limit: number,
  ): Promise<Pattern[]>;
  ofWorkspace(workspaceId: WorkspaceId): Promise<Pattern[]>;
}

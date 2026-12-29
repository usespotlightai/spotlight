import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import type { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { PatternSource } from '@maintenance/domain/value-objects/pattern-source';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { SearchWords } from '@shared-kernel/domain/value-objects/search-words.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const PATTERNS = Symbol('MAINTENANCE_PATTERNS');

// What a load of many patterns does with a stored one that no longer loads. 'fail' (the default) stops the load: for a caller that acts on which patterns are absent, such as one that adds a pattern it does not see, erases what it sees or withdraws a search no pattern it sees waits for. 'skip' leaves it out with a warning: for a caller that only shows patterns, or acts on each one it gets and on none it does not.
export type UnloadablePatterns = 'fail' | 'skip';

export interface PatternRepository {
  find(id: PatternId): Promise<Pattern | null>;
  ofLine(lineId: LineId, unloadable?: UnloadablePatterns): Promise<Pattern[]>;
  // Locked until the transaction ends, and the line with them, so that whoever adds a pattern after this sees those added before.
  ofLineLocked(
    lineId: LineId,
    unloadable?: UnloadablePatterns,
  ): Promise<Pattern[]>;
  // Locks the lines and all their patterns at once, as ofLineLocked does for one: for whoever changes the patterns of several.
  lockLines(lineIds: readonly LineId[]): Promise<void>;
  // Locks them until the transaction ends, in the order ofLineLocked takes: whoever saves several patterns at once locks them first, so that no two wait for each other.
  lock(ids: readonly PatternId[]): Promise<void>;
  withKey(
    lineId: LineId,
    source: PatternSource,
    key: string,
  ): Promise<Pattern | null>;
  // The pattern filed to the task, the lead of those filed together.
  fixedIn(taskId: TaskId): Promise<Pattern | null>;
  // Every pattern filed to the task, the lead first: linked patterns are filed together.
  allFixedIn(taskId: TaskId): Promise<Pattern[]>;
  // Every pattern dismissed because the pull requests of the task all closed: one of them can still merge.
  allClosedIn(taskId: TaskId): Promise<Pattern[]>;
  // Every pattern that waits for the team because the fix in one of these pull requests was reverted: the task of the fix can land one again.
  revertedIn(
    workspaceId: WorkspaceId,
    pullRequests: readonly PullRequestUrl[],
  ): Promise<Pattern[]>;
  withTask(taskId: TaskId): Promise<Pattern[]>;
  // The sweeps below act on each pattern they get, so they skip one that does not load.
  fixing(): Promise<Pattern[]>;
  filedToTasks(): Promise<Pattern[]>;
  // Patterns dismissed because the pull requests of their task all closed, until their dismissal ends: a merge heard later still fixes the pattern, but one Spotlight missed is no longer looked for.
  closedInTasks(now: Date): Promise<Pattern[]>;
  // Patterns that wait for the team because a fix that Spotlight can name was reverted.
  waitingAfterReverts(): Promise<Pattern[]>;
  // Patterns that wait for the team because they came back after the fix of the task.
  cameBackAfter(taskId: TaskId): Promise<Pattern[]>;
  // Patterns resolved by the fix of a task since `since`, or come back after one since then, on which a correction that nobody retracted says that a pull request was reverted.
  fixedInRevertedTasks(since: Date): Promise<Pattern[]>;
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
  // of the search, the latest seen first, at most `limit`. Only shown, so it skips one that does not load.
  listedMatching(
    teamId: TeamId,
    workspaceId: WorkspaceId,
    search: SearchWords,
    limit: number,
  ): Promise<Pattern[]>;
  ofWorkspace(
    workspaceId: WorkspaceId,
    unloadable?: UnloadablePatterns,
  ): Promise<Pattern[]>;
}

import { PatternReopened } from '@maintenance/domain/events/pattern-reopened.event';
import { PatternSettled } from '@maintenance/domain/events/pattern-settled.event';
import { PatternSurfaced } from '@maintenance/domain/events/pattern-surfaced.event';
import { InvalidCorrectionPatternError } from '@maintenance/domain/exceptions/invalid-correction-pattern.error';
import type { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { HistoryCheck } from '@maintenance/domain/value-objects/history-check';
import type { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { PatternRoute } from '@maintenance/domain/value-objects/pattern-route';
import type { PatternType } from '@maintenance/domain/value-objects/pattern-type';
import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const DAY_MS = 24 * 60 * 60 * 1000;

const READY_CORRECTIONS = 3;

const READY_TASKS = 2;

export const READY_WITHIN_MS = 14 * DAY_MS;

export type PatternFilingBlock = 'not-waiting' | 'search-asked';

export const RESOLVED_AFTER_MS = 30 * DAY_MS;

export const DISMISSED_FOR_MS = 90 * DAY_MS;

export const SEARCH_CLAIM_MS = 10 * 60 * 1_000;

export const PATTERN_STATES = [
  'watching',
  'surfaced',
  'filed',
  'fixing',
  'resolved',
  'dismissed',
] as const;

export type PatternState = (typeof PATTERN_STATES)[number];

export interface PatternMember {
  readonly correctionId: CorrectionId;
  readonly taskId: TaskId;
  readonly stationId: StationId;
  readonly at: Date;
}

export interface PatternDismissal {
  readonly by: UserId | null;
  readonly at: Date;
  readonly until: Date;
}

export interface PatternHistory {
  readonly filed: number;
  readonly merged: number;
  readonly closed: number;
  readonly dismissed: number;
}

export interface FixPullRequest {
  readonly merged: boolean;
  readonly closed: boolean;
}

const NO_HISTORY: PatternHistory = {
  filed: 0,
  merged: 0,
  closed: 0,
  dismissed: 0,
};

export interface PatternTally {
  readonly corrections: number;
  readonly tasks: number;
}

interface PatternFields {
  readonly id: PatternId;
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly lineId: LineId;
  readonly key: string;
  readonly summary: string;
  readonly type: PatternType;
  readonly members: readonly PatternMember[];
  readonly state: PatternState;
  readonly route: PatternRoute | null;
  readonly surfacedAt: Date | null;
  readonly fixingSince: Date | null;
  readonly searchClaimedAt: Date | null;
  readonly dismissal: PatternDismissal | null;
  readonly historyCheck: HistoryCheck | null;
  readonly history: PatternHistory;
  readonly version: number;
}

const tallyOf = (members: readonly PatternMember[]): PatternTally => ({
  corrections: members.length,
  tasks: new Set(members.map((each) => each.taskId.value)).size,
});

const readyBy = (tally: PatternTally, times = 1): boolean =>
  tally.corrections >= READY_CORRECTIONS * times && tally.tasks >= READY_TASKS;

export class CorrectionPattern extends EventRecorder {
  private constructor(
    private readonly s: PatternFields,
    readonly isWithdrawn = false,
  ) {
    super();
  }

  static started(input: {
    id: PatternId;
    workspaceId: WorkspaceId;
    teamId: TeamId;
    lineId: LineId;
    key: string;
    summary: string;
    type: PatternType;
    member: PatternMember;
    surfaces: boolean;
  }): CorrectionPattern {
    const watching = new CorrectionPattern({
      id: input.id,
      workspaceId: input.workspaceId,
      teamId: input.teamId,
      lineId: input.lineId,
      key: input.key,
      summary: input.summary,
      type: input.type,
      members: [input.member],
      state: 'watching',
      route: null,
      surfacedAt: null,
      fixingSince: null,
      searchClaimedAt: null,
      dismissal: null,
      historyCheck: null,
      history: NO_HISTORY,
      version: 0,
    });

    return watching.surfacedWhenReady(input.member.at, input.surfaces);
  }

  static rehydrate(fields: PatternFields): CorrectionPattern {
    if (fields.version < 0) {
      throw new InconsistentStateError(
        'correction pattern',
        'has a negative version',
      );
    }

    if (fields.members.length === 0) {
      throw new InconsistentStateError(
        'correction pattern',
        'has no corrections',
      );
    }

    if ((fields.state === 'dismissed') !== (fields.dismissal !== null)) {
      throw new InconsistentStateError(
        'correction pattern',
        'is dismissed without a dismissal, or the other way round',
      );
    }

    const { history } = fields;

    if (
      [history.filed, history.merged, history.closed, history.dismissed].some(
        (each) => !Number.isInteger(each) || each < 0,
      ) ||
      history.merged + history.closed > history.filed
    ) {
      throw new InconsistentStateError(
        'correction pattern',
        'has a negative history or more fixes ended than filed',
      );
    }

    if (fields.searchClaimedAt !== null && fields.state !== 'surfaced') {
      throw new InconsistentStateError(
        'correction pattern',
        'holds a station search claim while it does not wait for the team',
      );
    }

    if (fields.state === 'filed' && fields.route?.kind !== 'task') {
      throw new InconsistentStateError(
        'correction pattern',
        'is filed without its task',
      );
    }

    return new CorrectionPattern(fields);
  }

  get id(): PatternId {
    return this.s.id;
  }

  get workspaceId(): WorkspaceId {
    return this.s.workspaceId;
  }

  get teamId(): TeamId {
    return this.s.teamId;
  }

  get lineId(): LineId {
    return this.s.lineId;
  }

  get key(): string {
    return this.s.key;
  }

  get summary(): string {
    return this.s.summary;
  }

  get type(): PatternType {
    return this.s.type;
  }

  get members(): readonly PatternMember[] {
    return this.s.members;
  }

  get state(): PatternState {
    return this.s.state;
  }

  get route(): PatternRoute | null {
    return this.s.route;
  }

  get surfacedAt(): Date | null {
    return this.s.surfacedAt;
  }

  get fixingSince(): Date | null {
    return this.s.fixingSince;
  }

  get searchClaimedAt(): Date | null {
    return this.s.searchClaimedAt;
  }

  get dismissal(): PatternDismissal | null {
    return this.s.dismissal;
  }

  get historyCheck(): HistoryCheck | null {
    return this.s.historyCheck;
  }

  get history(): PatternHistory {
    return this.s.history;
  }

  get version(): number {
    return this.s.version;
  }

  get tally(): PatternTally {
    return tallyOf(this.s.members);
  }

  get lastCorrectedAt(): Date {
    return new Date(
      Math.max(...this.s.members.map((each) => each.at.getTime())),
    );
  }

  get fixedIn(): TaskId | null {
    return this.s.route?.kind === 'task' ? this.s.route.taskId : null;
  }

  get holdsSlot(): boolean {
    return this.s.state === 'filed' && this.s.route?.kind === 'task';
  }

  recentTally(now: Date): PatternTally {
    return tallyOf(
      this.s.members.filter(
        (each) => now.getTime() - each.at.getTime() <= READY_WITHIN_MS,
      ),
    );
  }

  rank(now: Date): number {
    const recent = this.recentTally(now);

    return recent.corrections * recent.tasks;
  }

  has(correctionId: CorrectionId): boolean {
    return this.s.members.some((each) =>
      each.correctionId.equals(correctionId),
    );
  }

  joined(member: PatternMember, surfaces: boolean): CorrectionPattern {
    if (this.has(member.correctionId)) {
      return this;
    }

    const joined = this.with({ members: [...this.s.members, member] });

    switch (this.s.state) {
      case 'watching':
        return joined.surfacedWhenReady(member.at, surfaces);
      case 'surfaced':
      case 'filed':
        return joined;
      case 'fixing':
      case 'resolved':
        return this.correctsAfterFix(member)
          ? joined.reopened(member.at)
          : joined;
      case 'dismissed':
        return joined.comebackWhenDue(member.at, surfaces);
    }
  }

  filingBlock(now: Date): PatternFilingBlock | null {
    if (this.s.state !== 'surfaced') {
      return 'not-waiting';
    }

    return this.s.searchClaimedAt &&
      now.getTime() - this.s.searchClaimedAt.getTime() < SEARCH_CLAIM_MS
      ? 'search-asked'
      : null;
  }

  ensureFileable(now: Date): void {
    switch (this.filingBlock(now)) {
      case 'not-waiting':
        throw new InvalidCorrectionPatternError(
          `is filed only once it surfaced, and this one is ${this.s.state}`,
        );
      case 'search-asked':
        throw new InvalidCorrectionPatternError(
          'is filed only once, and a station search for this one is being asked for',
        );
      case null:
        return;
    }
  }

  claimedForSearch(now: Date): CorrectionPattern {
    this.ensureFileable(now);

    if (this.s.type !== 'station') {
      throw new InvalidCorrectionPatternError(
        `goes to a station search only when it is about a station config, and this one is about ${this.s.type}`,
      );
    }

    return this.with({ searchClaimedAt: now });
  }

  claimReleased(claimedAt: Date): CorrectionPattern {
    return this.holdsClaim(claimedAt)
      ? this.with({ searchClaimedAt: null })
      : this;
  }

  filedToSearch(claimedAt: Date, now: Date): CorrectionPattern {
    if (!this.holdsClaim(claimedAt)) {
      throw new InvalidCorrectionPatternError(
        'is filed to a station search only under the claim that asked for it',
      );
    }

    return this.settledFiled({ kind: 'search' }, now);
  }

  filed(route: PatternRoute, now: Date): CorrectionPattern {
    this.ensureFileable(now);

    return this.settledFiled(route, now);
  }

  private holdsClaim(claimedAt: Date): boolean {
    return (
      this.s.state === 'surfaced' &&
      this.s.searchClaimedAt?.getTime() === claimedAt.getTime()
    );
  }

  private settledFiled(route: PatternRoute, now: Date): CorrectionPattern {
    const history = { ...this.s.history, filed: this.s.history.filed + 1 };
    const filed = this.with(
      route.kind === 'task'
        ? { state: 'filed', route, history }
        : { state: 'fixing', route, fixingSince: now, history },
    );
    filed.record(new PatternSettled(this.s.id, this.s.teamId, 'filed'));
    return filed;
  }

  merged(now: Date): CorrectionPattern {
    if (this.s.state !== 'filed') {
      return this;
    }

    return this.with({
      state: 'fixing',
      fixingSince: now,
      history: { ...this.s.history, merged: this.s.history.merged + 1 },
    });
  }

  abandoned(now: Date): CorrectionPattern {
    if (this.s.state !== 'filed') {
      return this;
    }

    return this.dismissedAt(null, now);
  }

  followed(
    pullRequests: readonly FixPullRequest[],
    now: Date,
  ): CorrectionPattern {
    if (
      pullRequests.length === 0 ||
      !pullRequests.every((each) => each.merged || each.closed)
    ) {
      return this;
    }

    return pullRequests.some((each) => each.merged)
      ? this.merged(now)
      : this.abandoned(now);
  }

  withdrawn(): CorrectionPattern {
    if (this.isWithdrawn) {
      return this;
    }

    const withdrawn = new CorrectionPattern(this.s, true);
    withdrawn.inheritEvents(this);
    withdrawn.record(new PatternSettled(this.s.id, this.s.teamId, 'withdrawn'));
    return withdrawn;
  }

  forgot(taskId: TaskId): CorrectionPattern {
    const kept = this.s.members.filter((each) => !each.taskId.equals(taskId));

    if (kept.length === this.s.members.length) {
      return this;
    }

    if (kept.length === 0) {
      return this.withdrawn();
    }

    const check = this.s.historyCheck;
    const results = check?.results.filter((each) =>
      kept.some((member) => member.correctionId.equals(each.correctionId)),
    );

    return this.with({
      members: kept,
      historyCheck:
        check && results && results.length > 0
          ? HistoryCheck.of({ command: check.command, at: check.at, results })
          : null,
    });
  }

  dismissed(by: UserId, now: Date): CorrectionPattern {
    if (this.s.state !== 'surfaced') {
      throw new InvalidCorrectionPatternError(
        `is dismissed only while it waits for the team, and this one is ${this.s.state}`,
      );
    }

    return this.dismissedAt(by, now);
  }

  quiet(now: Date): CorrectionPattern {
    const since = this.s.fixingSince;

    if (
      this.s.state !== 'fixing' ||
      !since ||
      now.getTime() - since.getTime() < RESOLVED_AFTER_MS
    ) {
      return this;
    }

    return this.with({ state: 'resolved' });
  }

  checked(check: HistoryCheck): CorrectionPattern {
    if (this.s.state !== 'filed' && this.s.state !== 'fixing') {
      throw new InvalidCorrectionPatternError(
        `is checked against its history only once it is filed, and this one is ${this.s.state}`,
      );
    }

    if (!check.results.every((each) => this.has(each.correctionId))) {
      throw new InvalidCorrectionPatternError(
        'history check reports only corrections of its pattern',
      );
    }

    return this.with({ historyCheck: check });
  }

  private correctsAfterFix(member: PatternMember): boolean {
    const since = this.s.fixingSince;

    return since === null || member.at.getTime() > since.getTime();
  }

  private dismissedAt(by: UserId | null, now: Date): CorrectionPattern {
    const history =
      by === null
        ? { ...this.s.history, closed: this.s.history.closed + 1 }
        : { ...this.s.history, dismissed: this.s.history.dismissed + 1 };
    const dismissed = this.with({
      history,
      state: 'dismissed',
      route: null,
      fixingSince: null,
      dismissal: {
        by,
        at: now,
        until: new Date(now.getTime() + DISMISSED_FOR_MS),
      },
    });
    dismissed.record(new PatternSettled(this.s.id, this.s.teamId, 'dismissed'));
    return dismissed;
  }

  private surfacedWhenReady(now: Date, surfaces: boolean): CorrectionPattern {
    return surfaces && readyBy(this.recentTally(now))
      ? this.surfaced(now)
      : this;
  }

  private comebackWhenDue(now: Date, surfaces: boolean): CorrectionPattern {
    const dismissal = this.s.dismissal;

    if (!dismissal || !surfaces) {
      return this;
    }

    const since = tallyOf(
      this.s.members.filter(
        (each) => each.at.getTime() > dismissal.at.getTime(),
      ),
    );
    const due =
      readyBy(since, 2) ||
      (now.getTime() >= dismissal.until.getTime() &&
        readyBy(this.recentTally(now)));

    return due ? this.surfaced(now) : this;
  }

  private reopened(now: Date): CorrectionPattern {
    const reopened = this.surfaced(now);
    reopened.record(
      new PatternReopened(
        this.s.id,
        this.s.teamId,
        this.fixedIn,
        this.s.summary,
      ),
    );
    return reopened;
  }

  private surfaced(now: Date): CorrectionPattern {
    const surfaced = this.with({
      state: 'surfaced',
      route: null,
      surfacedAt: now,
      fixingSince: null,
      dismissal: null,
      historyCheck: null,
    });
    const tally = surfaced.tally;
    surfaced.record(
      new PatternSurfaced(
        this.s.id,
        this.s.workspaceId,
        this.s.teamId,
        this.s.lineId,
        this.s.summary,
        this.s.type,
        tally.corrections,
        tally.tasks,
      ),
    );
    return surfaced;
  }

  private with(change: Partial<PatternFields>): CorrectionPattern {
    if (this.isWithdrawn) {
      throw new InvalidCorrectionPatternError('changes no more once withdrawn');
    }

    const merged = { ...this.s, ...change };
    const next = new CorrectionPattern(
      merged.state === 'surfaced'
        ? merged
        : { ...merged, searchClaimedAt: null },
    );
    next.inheritEvents(this);
    return next;
  }
}

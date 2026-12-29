import { SearchMonthNearlySpent } from '@replays/domain/events/search-month-nearly-spent.event';
import { MonthlyCeilingReachedError } from '@replays/domain/exceptions/monthly-ceiling-reached.error';
import {
  fitsMonth,
  type MonthCeilings,
  type MonthSpending,
  type MonthTally,
  monthTallyOf,
  nearlySpent,
  type SpendingSearch,
  type SpendPool,
  withoutSecondJudgings,
} from '@replays/domain/services/search-month';
import { monthStartOf } from '@replays/domain/services/search-schedule';
import { Money } from '@replays/domain/value-objects/money.vo';
import type { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const ADMISSION_LEASE_MS = 15 * 60 * 1000;

export interface SearchAdmission {
  readonly searchId: SearchId;
  readonly ceiling: Money;
  readonly pool: SpendPool;
  readonly admittedAt: Date;
}

const holdsLease = (admission: SearchAdmission, at: Date): boolean =>
  at.getTime() < admission.admittedAt.getTime() + ADMISSION_LEASE_MS;

interface State {
  readonly lineId: LineId;
  readonly month: Date;
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly admissions: readonly SearchAdmission[];
  // Whether the team was told this month that its searches committed most of the search ceiling.
  readonly warned: boolean;
  readonly version: number;
}

const HOLDER = 'line search budget';

export class LineSearchBudget extends EventRecorder {
  private constructor(
    private readonly state: State,
    readonly isDeleted = false,
  ) {
    super();
  }

  static open(input: {
    lineId: LineId;
    workspaceId: WorkspaceId;
    teamId: TeamId;
    at: Date;
  }): LineSearchBudget {
    return new LineSearchBudget({
      lineId: input.lineId,
      month: monthStartOf(input.at),
      workspaceId: input.workspaceId,
      teamId: input.teamId,
      admissions: [],
      warned: false,
      version: 0,
    });
  }

  static rehydrate(state: State): LineSearchBudget {
    if (state.month.getTime() !== monthStartOf(state.month).getTime()) {
      throw new InconsistentStateError(
        HOLDER,
        'starts at the start of a month',
      );
    }
    if (
      state.admissions.some((each, at) =>
        state.admissions
          .slice(0, at)
          .some((other) => other.searchId.equals(each.searchId)),
      )
    ) {
      throw new InconsistentStateError(HOLDER, 'admits each search once');
    }

    return new LineSearchBudget({
      ...state,
      admissions: [...state.admissions],
    });
  }

  get lineId(): LineId {
    return this.state.lineId;
  }

  get month(): Date {
    return this.state.month;
  }

  get workspaceId(): WorkspaceId {
    return this.state.workspaceId;
  }

  get teamId(): TeamId {
    return this.state.teamId;
  }

  get admissions(): readonly SearchAdmission[] {
    return this.state.admissions;
  }

  get warned(): boolean {
    return this.state.warned;
  }

  get version(): number {
    return this.state.version;
  }

  private countedAt(
    spending: MonthSpending,
    at: Date,
  ): {
    readonly kept: readonly SearchAdmission[];
    readonly searches: readonly SpendingSearch[];
  } {
    const started = spending.searches;
    const isStarted = (each: SearchAdmission): boolean =>
      started.some((search) => search.id.equals(each.searchId));
    const kept = this.state.admissions.filter(
      (each) => isStarted(each) || holdsLease(each, at),
    );
    const notStartedYet = kept
      .filter((each) => !isStarted(each))
      .map((each): SpendingSearch => ({
        id: each.searchId,
        holdsStation: true,
        spent: Money.none(each.ceiling.currency),
        budget: { ceiling: each.ceiling },
        spendPool: each.pool,
      }));

    return { kept, searches: [...started, ...notStartedYet] };
  }

  admits(searchId: SearchId): boolean {
    return this.state.admissions.some((each) => each.searchId.equals(searchId));
  }

  // What the month committed at a time, counting admitted searches not started yet at their ceilings.
  committedAt(spending: MonthSpending, at: Date, currency: string): MonthTally {
    return monthTallyOf(
      { ...spending, searches: this.countedAt(spending, at).searches },
      currency,
    );
  }

  // Admits a search whose ceiling fits what is left of its pool this month, counting admitted searches not started yet at their ceilings.
  admit(
    admission: SearchAdmission,
    stationId: StationId,
    ceilings: MonthCeilings,
    spending: MonthSpending,
  ): LineSearchBudget {
    if (this.admits(admission.searchId)) {
      return this;
    }

    const { kept, searches: counted } = this.countedAt(
      spending,
      admission.admittedAt,
    );
    const before = this.committedAt(
      spending,
      admission.admittedAt,
      ceilings.search.currency,
    );

    if (!fitsMonth(ceilings, before, admission.pool, admission.ceiling)) {
      throw new MonthlyCeilingReachedError(
        this.state.lineId,
        admission.pool,
        before[admission.pool],
        ceilings[admission.pool],
        admission.ceiling,
        fitsMonth(
          ceilings,
          this.committedAt(
            withoutSecondJudgings(spending),
            admission.admittedAt,
            ceilings.search.currency,
          ),
          admission.pool,
          admission.ceiling,
        ),
      );
    }

    // What second judgings hold for some days is not spent, and the team is told only once a month.
    const after = monthTallyOf(
      {
        ...withoutSecondJudgings(spending),
        searches: [
          ...counted,
          {
            id: admission.searchId,
            holdsStation: true,
            spent: Money.none(admission.ceiling.currency),
            budget: { ceiling: admission.ceiling },
            spendPool: admission.pool,
          },
        ],
      },
      ceilings.search.currency,
    );
    const warns = !this.state.warned && nearlySpent(ceilings, after);
    const admitted = this.with({
      admissions: [...kept, admission],
      warned: this.state.warned || warns,
    });

    if (warns) {
      admitted.record(
        new SearchMonthNearlySpent(
          this.state.workspaceId,
          this.state.teamId,
          this.state.lineId,
          stationId,
          this.state.month,
          after.search,
          ceilings.search,
          ceilings.sizedFrom,
        ),
      );
    }

    return admitted;
  }

  withdrawn(searchId: SearchId): LineSearchBudget {
    return this.admits(searchId)
      ? this.with({
          admissions: this.state.admissions.filter(
            (each) => !each.searchId.equals(searchId),
          ),
        })
      : this;
  }

  delete(): LineSearchBudget {
    const deleted = new LineSearchBudget(this.state, true);

    deleted.inheritEvents(this);

    return deleted;
  }

  private with(part: Partial<State>): LineSearchBudget {
    const next = new LineSearchBudget(
      { ...this.state, ...part },
      this.isDeleted,
    );

    next.inheritEvents(this);

    return next;
  }
}

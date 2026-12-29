import { CeilingLifted } from '@agents/domain/events/ceiling-lifted.event';
import { CeilingReached } from '@agents/domain/events/ceiling-reached.event';
import { ChargeSettled } from '@agents/domain/events/charge-settled.event';
import { RestBegan } from '@agents/domain/events/rest-began.event';
import { RestEnded } from '@agents/domain/events/rest-ended.event';
import type { AgentManager } from '@agents/domain/value-objects/agent-manager.vo';
import type { AgentName } from '@agents/domain/value-objects/agent-name.vo';
import type { MonthlyCeiling } from '@agents/domain/value-objects/monthly-ceiling.vo';
import { RunPrice } from '@agents/domain/value-objects/run-price.vo';
import type { SpendingMonth } from '@agents/domain/value-objects/spending-month.vo';
import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

// What one wake-up may cost, in US dollars, until its price is known.
const RESERVED = 0.5;

const HOUR_MS = 60 * 60_000;

/** Not yet: once a run in flight turns out cheaper than what is reserved for it. */
export type Room = 'yes' | 'not-yet' | 'no';

export interface Charge {
  // A wake-up, or a run that no wake-up started.
  readonly key: string;
  readonly dollars: number;
  readonly state: 'reserved' | 'settled';
  // A part of it had no known price.
  readonly estimated: boolean;
  readonly at: Date;
}

interface Props {
  readonly agentId: AgentId;
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly month: SpendingMonth;
  readonly charges: readonly Charge[];
  // It has no room under its ceiling, so the agent starts nothing by itself.
  readonly stopped: boolean;
  // It is close to its ceiling, so what is left is kept for questions of tasks. Never while it is stopped.
  readonly resting: boolean;
  // Since when it stops or rests. Null when it does neither, or did before Spotlight kept the time.
  readonly heldSince: Date | null;
  // The ceilings that the team heard it reached.
  readonly announced: readonly number[];
  // The ceilings that the team heard it came close to.
  readonly warned: readonly number[];
  readonly version: number;
}

interface Spender {
  readonly name: AgentName;
  readonly managedBy: AgentManager;
  readonly monthlyCeiling: MonthlyCeiling;
}

// The same news again raises nothing.
const isRaisedBy = (charge: Charge, price: RunPrice): boolean =>
  charge.estimated && price.dollars > charge.dollars;

const sumOf = (charges: readonly Charge[]): number =>
  charges.reduce((sum, each) => sum + each.dollars, 0);

/** A fifth of the ceiling, and room for one at least, is kept for questions of tasks. */
const leftForOwnWork = ({ dollars }: MonthlyCeiling): number =>
  Math.min((dollars * 4) / 5, dollars - RESERVED);

const including = (
  ceilings: readonly number[],
  ceiling: number,
): readonly number[] => [...new Set([...ceilings, ceiling])];

/** What an agent spent in a month on work that nobody asked for, and what its wake-ups in flight may still cost. */
export class AgentSpend extends EventRecorder {
  /** How long after the end of a run its price may still come before the reservation is charged instead. */
  static readonly PRICE_COMES_WITHIN_MS = 3 * HOUR_MS;

  private constructor(
    private readonly props: Props,
    readonly isDeleted = false,
  ) {
    super();
  }

  static start(
    input: Pick<Props, 'agentId' | 'workspaceId' | 'teamId' | 'month'>,
  ): AgentSpend {
    return new AgentSpend({
      ...input,
      charges: [],
      stopped: false,
      resting: false,
      heldSince: null,
      announced: [],
      warned: [],
      version: 0,
    });
  }

  static rehydrate(props: Props): AgentSpend {
    return new AgentSpend(props);
  }

  /**
   * Whether one more wake-up fits under the ceiling. Not yet: only once a run in flight turns out cheaper than what is
   * reserved for it. What is reserved for the one asked about already is not counted beside it.
   */
  roomUnder(ceiling: MonthlyCeiling, wakeUp: string | null = null): Room {
    return this.roomIn(ceiling.dollars, wakeUp);
  }

  /** The same for what neither a person nor a task waits for. It leaves a part of the ceiling to questions of tasks. */
  roomForOwnWork(ceiling: MonthlyCeiling, wakeUp: string | null = null): Room {
    return this.roomIn(leftForOwnWork(ceiling), wakeUp);
  }

  private roomIn(dollars: number, wakeUp: string | null): Room {
    if (this.spent + RESERVED > dollars) {
      return 'no';
    }

    const others = this.props.charges.filter(
      (each) => each.key !== wakeUp || each.state === 'settled',
    );

    return sumOf(others) + RESERVED > dollars ? 'not-yet' : 'yes';
  }

  /** Reserves what a run may cost. The same one is reserved once. */
  reserve(key: string, at: Date): AgentSpend {
    return this.holds(key)
      ? this
      : this.with({
          charges: [
            ...this.props.charges,
            { key, dollars: RESERVED, state: 'reserved', estimated: true, at },
          ],
        });
  }

  /**
   * Puts the price in the place of the reservation. A part without a price costs at least what was reserved. A price that
   * comes after an estimate was charged takes its place too, unless it is lower: what was charged never falls.
   */
  settle(key: string, price: RunPrice, at: Date): AgentSpend {
    const charge = this.props.charges.find((each) => each.key === key);

    if (!charge || (charge.state === 'settled' && !isRaisedBy(charge, price))) {
      return this;
    }

    const settled = this.replacing(key, (before) => [
      {
        ...before,
        dollars: price.complete
          ? price.dollars
          : Math.max(price.dollars, before.dollars),
        state: 'settled',
        estimated: !price.complete,
      },
    ]);

    return this.settledAs(settled, at);
  }

  /** The charge of a run of this wake-up: its own, when it shares the wake-up with another run, or that of the wake-up. */
  chargeOf(wakeUp: string, run: string): string {
    return this.holds(run) ? run : wakeUp;
  }

  /**
   * Another run of a wake-up takes the place of one that a person overtook. One that began costs what it did, so both are
   * charged, in the month in which the wake-up was let go.
   */
  overtake(
    { wakeUp, run, by }: { wakeUp: string; run: string; by: string },
    began: boolean,
  ): AgentSpend {
    const charge = this.props.charges.find((each) => each.key === wakeUp);

    if (!charge) {
      return this;
    }

    if (charge.state === 'reserved') {
      return began ? this.reserve(run, charge.at) : this;
    }

    // An earlier run keeps the charge of the wake-up, so the next one gets its own. What never began leaves it its own.
    const left = began
      ? this
      : this.with({
          charges: this.replacing(run, (each) =>
            each.state === 'reserved' ? [] : [each],
          ),
        });

    return left.reserve(by, charge.at);
  }

  /** Charges the reservation once the price of a run that ended is long overdue. */
  giveUpOnPrice(key: string, endedAt: Date, at: Date): AgentSpend {
    return this.isReserved(key) &&
      at.getTime() - endedAt.getTime() >= AgentSpend.PRICE_COMES_WITHIN_MS
      ? this.settle(key, RunPrice.unknown, at)
      : this;
  }

  /** Gives the reservation back: no run ever began, or there is no room for one any more. */
  release(key: string, at: Date): AgentSpend {
    return this.isReserved(key)
      ? this.settledAs(
          this.replacing(key, () => []),
          at,
        )
      : this;
  }

  /**
   * Stops the agent when it has no room left, lets its own work rest while only questions have some, and lets it go on
   * when it has some again. Only spent money counts: what is reserved may still come back.
   */
  weigh(agent: Spender, at: Date): AgentSpend {
    const { monthlyCeiling } = agent;
    const ceiling = monthlyCeiling.dollars;

    if (this.roomUnder(monthlyCeiling) === 'no') {
      const reached = this.holding({ stopped: true, resting: false }, at);

      return this.announced.includes(ceiling)
        ? reached
        : reached.telling(
            { announced: including(this.announced, ceiling) },
            new CeilingReached(...this.newsOf(agent, at)),
          );
    }

    if (this.roomForOwnWork(monthlyCeiling) === 'no') {
      const resting = this.holding({ stopped: false, resting: true }, at);

      return this.warned.includes(ceiling)
        ? resting
        : resting.telling(
            { warned: including(this.warned, ceiling) },
            new RestBegan(...this.newsOf(agent, at)),
          );
    }

    return this.lift(at);
  }

  /** Lets the agent go on: it has room, or the month is over. */
  lift(at: Date): AgentSpend {
    return this.holding({ stopped: false, resting: false }, at);
  }

  private holding(
    holds: Pick<Props, 'stopped' | 'resting'>,
    at: Date,
  ): AgentSpend {
    if (holds.stopped === this.stopped && holds.resting === this.resting) {
      return this;
    }

    const next = this.with({
      ...holds,
      heldSince: this.heldSinceOnce(holds, at),
    });

    if (this.stopped && !holds.stopped) {
      next.record(
        new CeilingLifted(
          this.agentId,
          this.workspaceId,
          this.teamId,
          this.heldSince,
          at,
        ),
      );
    }

    if (this.resting && !holds.resting) {
      next.record(
        new RestEnded(
          this.agentId,
          this.workspaceId,
          this.teamId,
          this.heldSince,
          at,
        ),
      );
    }

    return next;
  }

  // It rests before it stops, so the time stays until it does neither.
  private heldSinceOnce(
    { stopped, resting }: Pick<Props, 'stopped' | 'resting'>,
    at: Date,
  ): Date | null {
    if (!stopped && !resting) {
      return null;
    }

    return this.stopped || this.resting ? this.heldSince : at;
  }

  private telling(
    told: Partial<Pick<Props, 'announced' | 'warned'>>,
    news: CeilingReached | RestBegan,
  ): AgentSpend {
    const next = this.with(told);

    next.record(news);

    return next;
  }

  private newsOf(
    agent: Spender,
    at: Date,
  ): ConstructorParameters<typeof CeilingReached> {
    return [
      this.agentId,
      this.workspaceId,
      this.teamId,
      agent.name.value,
      agent.managedBy,
      this.month,
      agent.monthlyCeiling.dollars,
      at,
    ];
  }

  /** Its agent is gone, so nobody has to hear of it. */
  delete(): AgentSpend {
    const gone = new AgentSpend(this.props, true);

    gone.inheritEvents(this);

    return gone;
  }

  holds(key: string): boolean {
    return this.props.charges.some((each) => each.key === key);
  }

  get agentId(): AgentId {
    return this.props.agentId;
  }

  get workspaceId(): WorkspaceId {
    return this.props.workspaceId;
  }

  get teamId(): TeamId {
    return this.props.teamId;
  }

  get month(): SpendingMonth {
    return this.props.month;
  }

  get charges(): readonly Charge[] {
    return this.props.charges;
  }

  get heldSince(): Date | null {
    return this.props.heldSince;
  }

  get stopped(): boolean {
    return this.props.stopped;
  }

  get resting(): boolean {
    return this.props.resting;
  }

  get announced(): readonly number[] {
    return this.props.announced;
  }

  get warned(): readonly number[] {
    return this.props.warned;
  }

  get version(): number {
    return this.props.version;
  }

  get isNew(): boolean {
    return this.props.version === 0;
  }

  get spent(): number {
    return sumOf(this.settled);
  }

  // A run this month had no known price.
  get estimated(): boolean {
    return this.settled.some((each) => each.estimated);
  }

  private get settled(): readonly Charge[] {
    return this.props.charges.filter((each) => each.state === 'settled');
  }

  private isReserved(key: string): boolean {
    return this.props.charges.some(
      (each) => each.key === key && each.state === 'reserved',
    );
  }

  private replacing(
    key: string,
    put: (before: Charge) => readonly Charge[],
  ): readonly Charge[] {
    return this.props.charges.flatMap((each) =>
      each.key === key ? put(each) : [each],
    );
  }

  private settledAs(charges: readonly Charge[], at: Date): AgentSpend {
    const next = this.with({ charges });

    next.record(
      new ChargeSettled(this.agentId, this.workspaceId, this.teamId, at),
    );

    return next;
  }

  private with(change: Partial<Props>): AgentSpend {
    const next = new AgentSpend({ ...this.props, ...change });

    next.inheritEvents(this);

    return next;
  }
}

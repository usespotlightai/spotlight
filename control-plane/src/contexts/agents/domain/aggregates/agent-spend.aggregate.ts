import { CeilingLifted } from '@agents/domain/events/ceiling-lifted.event';
import { CeilingReached } from '@agents/domain/events/ceiling-reached.event';
import { ChargeSettled } from '@agents/domain/events/charge-settled.event';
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
  // Null when it is not stopped, or was before Spotlight kept the time.
  readonly stoppedAt: Date | null;
  // The ceilings that the team heard it reached.
  readonly announced: readonly number[];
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
      stoppedAt: null,
      announced: [],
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
  roomUnder(
    ceiling: MonthlyCeiling,
    wakeUp: string | null = null,
  ): 'yes' | 'not-yet' | 'no' {
    if (this.spent + RESERVED > ceiling.dollars) {
      return 'no';
    }

    const others = this.props.charges.filter(
      (each) => each.key !== wakeUp || each.state === 'settled',
    );

    return sumOf(others) + RESERVED > ceiling.dollars ? 'not-yet' : 'yes';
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

  /** Stops the agent when it has no room left, and lets it go on when it has some again. */
  weigh(agent: Spender, at: Date): AgentSpend {
    const ceiling = agent.monthlyCeiling.dollars;
    const stopped = this.roomUnder(agent.monthlyCeiling) === 'no';

    if (!stopped) {
      return this.lift(at);
    }

    if (this.stopped && this.props.announced.includes(ceiling)) {
      return this;
    }

    const reached = this.with({
      stopped,
      stoppedAt: this.stopped ? this.stoppedAt : at,
      announced: [...new Set([...this.props.announced, ceiling])],
    });

    if (!this.props.announced.includes(ceiling)) {
      reached.record(
        new CeilingReached(
          this.agentId,
          this.workspaceId,
          this.teamId,
          agent.name.value,
          agent.managedBy,
          this.month,
          ceiling,
          at,
        ),
      );
    }

    return reached;
  }

  /** Lets the agent go on: it has room, or the month is over. */
  lift(at: Date): AgentSpend {
    if (!this.stopped) {
      return this;
    }

    const lifted = this.with({ stopped: false, stoppedAt: null });

    lifted.record(
      new CeilingLifted(
        this.agentId,
        this.workspaceId,
        this.teamId,
        this.stoppedAt,
        at,
      ),
    );

    return lifted;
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

  get stoppedAt(): Date | null {
    return this.props.stoppedAt;
  }

  get stopped(): boolean {
    return this.props.stopped;
  }

  get announced(): readonly number[] {
    return this.props.announced;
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

import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import {
  JOB_LEASE_MS,
  MAX_JOB_ATTEMPTS,
  PendingJob,
  WAIT_MS,
} from '@shared-kernel/domain/value-objects/pending-job.vo';

/**
 * The highest number of a session Spotlight asks for by itself. Higher numbers are stored for the sessions people asked
 * for. Were `MAX_JOB_ATTEMPTS` raised, 5 and up would turn into Spotlight's own, so those rows must be renumbered first.
 */
const LAST_OWN_SESSION = MAX_JOB_ATTEMPTS;

/**
 * The job that drafts a stack, with the number of the session it works on. The number is kept from before the session
 * is asked for until its answer is used, so a server that takes over from a lost one asks for the same session. It is
 * null when the next session is still to be numbered.
 *
 * Spotlight's own sessions have the number of the attempt that asks for them, so none is higher than
 * `LAST_OWN_SESSION`. A higher number says that a person asked, either for this session, with which every attempt goes
 * on, or for the one whose layers it took from another stack. The second kind of number may belong to no session.
 */
export class DraftingJob {
  private constructor(
    readonly job: PendingJob,
    readonly session: number | null,
  ) {}

  static fresh(): DraftingJob {
    return new DraftingJob(PendingJob.fresh(), null);
  }

  /** For one session more, which a person asks for. Its number was never used, also where older ones were not kept. */
  again(): DraftingJob {
    return new DraftingJob(
      PendingJob.fresh(),
      Math.max(this.session ?? 0, LAST_OWN_SESSION) + 1,
    );
  }

  /**
   * For layers that another stack got in the session a person asked for, so they count as that person's here too. It asks
   * for no session, so the number is no other stack's: it only is one of those kept for people.
   */
  takesFromPerson(): DraftingJob {
    return this.byPerson ? this : this.again();
  }

  /** Nothing is left to draft. The number a person's session had is kept, so that the next one gets another. */
  finish(): DraftingJob {
    return new DraftingJob(PendingJob.fresh(), this.kept);
  }

  static rehydrate(job: PendingJob, session: number | null): DraftingJob {
    if (session !== null && (!Number.isInteger(session) || session < 1)) {
      throw new InconsistentStateError(
        'change stack',
        `works on session ${session}`,
      );
    }

    // A server that knows no sessions started the job afresh and left the number of a session before that. Waiting hands
    // an attempt back, so one attempt less than the number is no sign of it.
    const attempts = job.attempts + (job.waitingSince === null ? 0 : 1);
    const isLeftOver =
      session !== null && session <= LAST_OWN_SESSION && attempts < session;

    return new DraftingJob(job, isLeftOver ? null : session);
  }

  /** Whether a person asked for its session or for the layers it took. Neither may lead to another session by itself. */
  get byPerson(): boolean {
    return this.session !== null && this.session > LAST_OWN_SESSION;
  }

  /** The number the next attempt goes on with: only a person's session outlives an attempt that is given up. */
  private get kept(): number | null {
    return this.byPerson ? this.session : null;
  }

  /** The number under which the session is asked for. */
  get round(): number {
    return this.session ?? this.job.attempts;
  }

  get exhausted(): boolean {
    return this.job.exhausted;
  }

  /** Whether the day to wait for the session is over, so what it gives now is its last chance. */
  get waitedTooLong(): boolean {
    return this.job.waitedTooLong;
  }

  /**
   * Whether the attempt under way goes on with the session of an earlier one, whose server was lost, and has the time
   * to ask for another when that one gives nothing.
   */
  get takesOver(): boolean {
    return (
      this.session !== null &&
      this.job.attempts > this.session &&
      !this.waitedTooLong
    );
  }

  /** Whether a server has only just taken it up for a session that nobody asked for yet. */
  get unasked(): boolean {
    const first = this.byPerson ? 1 : this.session;

    return this.job.attempts === first && this.job.waitingSince === null;
  }

  /** Whether its next session is still to be asked for, once a server takes it up. */
  get awaitsSession(): boolean {
    return (
      this.session === null ||
      (this.byPerson &&
        this.job.attempts === 0 &&
        this.job.waitingSince === null)
    );
  }

  /** Since when the session it works on is asked for. Null when it works on none, or a lost server did not say. */
  get askedAt(): Date | null {
    const { nextAttemptAt, waitingSince } = this.job;

    if (this.unasked && nextAttemptAt) {
      return new Date(nextAttemptAt.getTime() - JOB_LEASE_MS);
    }

    return this.session === null ? null : waitingSince;
  }

  /** When the day to wait for its session is over. Before it waits for one, that day begins once a server asks for it. */
  waitsUntil(now: Date): Date {
    const { nextAttemptAt } = this.job;
    const rests = this.awaitsSession && !this.job.isDue(now);

    return this.job.waitsUntil(rests && nextAttemptAt ? nextAttemptAt : now);
  }

  /** Gives its try back unused and looks again in `WAIT_MS`. Unlike waiting, this takes nothing from its day. */
  stepBack(now: Date): DraftingJob {
    const next = new Date(now.getTime() + WAIT_MS);

    return new DraftingJob(this.job.hold(now).scheduleRetryAt(next), this.kept);
  }

  /**
   * Leases the job to a server that asks for a session of its own, or takes over the one a lost server left. When no
   * server was there for a day to ask anew, the session it asks for now is the last, with a day of its own. A job that
   * is retried does not wait, and keeps its attempts.
   */
  lease(now: Date): DraftingJob {
    const isLast =
      this.session === null &&
      this.job.attempts > 0 &&
      this.job.waitingSince !== null &&
      this.job.isLeftAlone(now);
    // A retry forgets how long it waited, so the last session has a day of its own.
    const leased = isLast
      ? this.job.scheduleRetryAt(now).startLastAttempt(now).lease(now)
      : this.job.lease(now);

    return new DraftingJob(leased, this.session ?? leased.attempts);
  }

  renewLease(now: Date): DraftingJob {
    return new DraftingJob(this.job.renewLease(now), this.session);
  }

  wait(now: Date): DraftingJob {
    return new DraftingJob(this.job.wait(now), this.session);
  }

  /**
   * The attempt that took over found a session of no use, so it asks for one of its own at once, in the time that is
   * left to wait. Its number was never used: it is higher than that of the session it found.
   */
  askAnew(now: Date): DraftingJob {
    return new DraftingJob(this.job.startOver(now), null);
  }

  /** As `askAnew`, but the session it asks for is the last. */
  askOnceMore(now: Date): DraftingJob {
    return new DraftingJob(this.job.startLastAttempt(now), null);
  }

  scheduleRetry(now: Date): DraftingJob {
    return new DraftingJob(this.job.scheduleRetry(now), this.kept);
  }

  /**
   * Looks again now, when it waits. One that is due, on its last attempt or read for the last time is still in the hands
   * of a server, whose work this would throw away.
   */
  wake(now: Date): DraftingJob {
    if (this.job.isDue(now) || this.job.exhausted) {
      return this;
    }

    const woken = this.job.wake(now);

    return woken === this.job ? this : new DraftingJob(woken, this.session);
  }
}

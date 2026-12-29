import { Routine } from '@agents/domain/aggregates/routine.aggregate';
import { RoutineManagedInTerraformError } from '@agents/domain/exceptions/routine-managed-in-terraform.error';
import type { RoutineCalendar } from '@agents/domain/services/routine-calendar';
import { EndedTurn } from '@agents/domain/value-objects/ended-turn.vo';
import { RoutineAuthor } from '@agents/domain/value-objects/routine-author.vo';
import { RoutineDefinition } from '@agents/domain/value-objects/routine-definition.vo';
import { RoutineId } from '@agents/domain/value-objects/routine-id.vo';
import { RoutineSchedule } from '@agents/domain/value-objects/routine-schedule.vo';
import { RoutineTask } from '@agents/domain/value-objects/routine-task.vo';
import { RoutineTrigger } from '@agents/domain/value-objects/routine-trigger.vo';
import { WakeUpId } from '@agents/domain/value-objects/wake-up-id.vo';
import {
  type RoutinePlace,
  WakeUpPlace,
} from '@agents/domain/value-objects/wake-up-place.vo';
import type { WakeUpResult } from '@agents/domain/value-objects/wake-up-state';
import {
  causeOf,
  EVERY_MINUTE,
  JUNO,
  minutesAfter,
  NOON,
} from '@agents/domain/woken-agent.fake-spec';
import { firstOf } from '@shared-kernel/domain/item-at';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { describe, expect, it } from 'vitest';

const ANN = RoutineAuthor.of({ kind: 'person', id: 'ann' });
const ITSELF = RoutineAuthor.of({ kind: 'agent', id: 'run_1' });
const TASK = RoutineTask.of({ title: 'Look', instruction: 'Look at main.' });

const ANNS_CHAT = WakeUpPlace.privateChat('chat_1', UserId.of('ann'));

// So that a routine that asks forever fails its test, and does not hang it.
const askedAtMost = (times: number, calendar: RoutineCalendar) => {
  let asked = 0;

  return {
    nextAfter: (cron: string, timezone: string, from: Date): Date => {
      asked += 1;

      if (asked > times) {
        throw new Error(`asked the calendar more than ${times} times`);
      }

      return calendar.nextAfter(cron, timezone, from);
    },
  };
};

const turn = (number: number) =>
  causeOf(`routine:routine_1:${number}`, 'follow-up');

const planned = (
  schedule: RoutineSchedule,
  by = ANN,
  place: RoutinePlace = WakeUpPlace.main,
) =>
  Routine.plan({
    id: RoutineId.of('routine_1'),
    agent: JUNO,
    by,
    task: TASK,
    schedule,
    place,
    at: NOON,
    calendar: EVERY_MINUTE,
  });

const repeating = (by = ANN) =>
  planned(RoutineSchedule.repeating('* * * * *', null, EVERY_MINUTE), by);

const followUp = () =>
  planned(
    RoutineSchedule.once(minutesAfter(10), null, EVERY_MINUTE, NOON),
    ITSELF,
  );

const waitsFor = (instruction: string) =>
  RoutineDefinition.of({
    key: 'red-main',
    trigger: RoutineTrigger.event({
      event: 'github.checks.failed',
      match: { branch: 'main' },
    }),
    instruction,
  });

const declared = () =>
  Routine.declare({
    id: RoutineId.of('routine_1'),
    agent: JUNO,
    definition: waitsFor('Look.'),
    version: 3,
    at: NOON,
    calendar: EVERY_MINUTE,
  });

const after = (routine: Routine, ...results: readonly WakeUpResult[]) =>
  routine.countTurns(
    results.map((result, at) =>
      EndedTurn.of(WakeUpId.of(`wake_${at}`), result),
    ),
    NOON,
  );

const LOST = [EndedTurn.of(WakeUpId.of('wake_1'), 'failed')];

const kinds = (routine: Routine) => routine.pullEvents().map((e) => e.kind);

const lastOf = (routine: Routine) => firstOf(routine.pullEvents().slice(-1));

describe('Routine', () => {
  it('takes no turn before it is due', () => {
    const routine = followUp();

    expect(routine.takeTurn(true, minutesAfter(9), EVERY_MINUTE)).toBe(routine);
  });

  it('takes the one turn of a follow-up, and is then finished', () => {
    const taken = followUp().takeTurn(true, minutesAfter(10), EVERY_MINUTE);

    expect(taken.state).toBe('finished');
    expect(taken.nextDueAt).toBeNull();
    expect(lastOf(taken)).toMatchObject({
      kind: 'routine.came-due',
      cause: { kind: 'follow-up', key: 'routine:routine_1:1', late: false },
    });
  });

  it('keeps a follow-up until the agent may start something, and then says that it is late', () => {
    const held = followUp().takeTurn(false, minutesAfter(10), EVERY_MINUTE);

    expect(held.state).toBe('active');
    expect(held.turns).toBe(0);
    expect(
      lastOf(held.takeTurn(true, minutesAfter(60), EVERY_MINUTE)),
    ).toMatchObject({ cause: { late: true } });
  });

  it('skips a turn of a repeating routine while the agent may not start anything', () => {
    const skipped = repeating().takeTurn(false, minutesAfter(1), EVERY_MINUTE);

    expect(skipped.turns).toBe(0);
    expect(kinds(skipped)).toEqual(['routine.changed']);
  });

  it('leaves 15 minutes between two turns, and makes up for none that it missed', () => {
    const onTime = repeating().takeTurn(true, minutesAfter(1), EVERY_MINUTE);
    const late = repeating().takeTurn(true, minutesAfter(300), EVERY_MINUTE);

    expect(onTime.nextDueAt).toEqual(minutesAfter(16));
    expect(late.nextDueAt).toEqual(minutesAfter(301));
    expect(late.turns).toBe(1);
  });

  it.each([
    [
      'a time that has passed',
      (_cron: string, _timezone: string, from: Date) =>
        new Date(from.getTime() - 1),
    ],
    [
      'the moment it was asked for',
      (_cron: string, _timezone: string, from: Date) => from,
    ],
    ['no time at all', () => new Date(NaN)],
  ])('is not due at once when the calendar answers with %s', (_, nextAfter) => {
    const calendar = askedAtMost(100, { nextAfter });
    const taken = repeating().takeTurn(true, minutesAfter(1), calendar);

    const resumed = after(repeating(), 'failed', 'failed', 'failed').resume(
      NOON,
      calendar,
    );

    expect(resumed.nextDueAt).toEqual(minutesAfter(24 * 60));
    expect(taken.turns).toBe(1);
    expect(taken.nextDueAt?.getTime()).toBeGreaterThan(
      minutesAfter(24 * 60).getTime(),
    );
  });

  it('goes on a day later when the calendar was wrong only once', () => {
    let asked = 0;
    const nextAfter = (from: Date): Date => {
      asked += 1;

      return asked === 1 ? from : new Date(from.getTime() + 60_000);
    };

    expect(
      repeating().takeTurn(true, minutesAfter(1), {
        nextAfter: (_cron, _timezone, from) => nextAfter(from),
      }).nextDueAt,
    ).toEqual(minutesAfter(24 * 60 + 2));
  });

  it('gives a follow-up its turn back when the agent was stopped first', () => {
    const lost = followUp()
      .takeTurn(true, minutesAfter(10), EVERY_MINUTE)
      .loseTurn(turn(1), minutesAfter(10));

    expect(lost.state).toBe('active');
    expect(lost.nextDueAt?.getTime()).toBeGreaterThan(
      minutesAfter(10).getTime(),
    );
  });

  it('knows the turn that a follow-up ended with, and not one that it got back', () => {
    const taken = followUp().takeTurn(true, minutesAfter(10), EVERY_MINUTE);
    const back = taken.loseTurn(turn(1), minutesAfter(10));
    const again = back.takeTurn(true, minutesAfter(11), EVERY_MINUTE);
    const routine = repeating().takeTurn(true, minutesAfter(1), EVERY_MINUTE);

    expect(taken.endedWith(turn(1))).toBe(true);
    expect(back.endedWith(turn(1))).toBe(false);
    expect(again.endedWith(turn(1))).toBe(false);
    expect(again.endedWith(turn(2))).toBe(true);
    expect(routine.endedWith(turn(1))).toBe(false);
  });

  it('gives no turn back twice, or after a later one', () => {
    const again = followUp()
      .takeTurn(true, minutesAfter(10), EVERY_MINUTE)
      .loseTurn(turn(1), minutesAfter(10));
    const second = again.takeTurn(true, minutesAfter(20), EVERY_MINUTE);

    expect(again.loseTurn(turn(1), minutesAfter(11))).toBe(again);
    expect(second.state).toBe('finished');
    expect(second.loseTurn(turn(1), minutesAfter(21))).toBe(second);
  });

  it('ends with its private chat, and tries again in the team chat', () => {
    const cancelled = (place: RoutinePlace) =>
      planned(
        RoutineSchedule.repeating('* * * * *', null, EVERY_MINUTE),
        ANN,
        place,
      ).loseConversation(turn(1), LOST, NOON);
    const gone = cancelled(ANNS_CHAT);

    expect(gone.isDeleted).toBe(true);
    expect(kinds(gone)).toEqual(['routine.changed']);
    expect(cancelled(WakeUpPlace.main)).toMatchObject({
      isDeleted: false,
      failures: 1,
    });
    expect(
      followUp()
        .takeTurn(true, minutesAfter(10), EVERY_MINUTE)
        .loseConversation(turn(1), LOST, minutesAfter(10)).state,
    ).toBe('active');
  });

  it('opens what a private chat planned only to its person', () => {
    const { schedule } = repeating();
    const seenBy = (place: RoutinePlace) =>
      [UserId.of('ann'), UserId.of('ben'), null].map((viewer) =>
        planned(schedule, ANN, place).isOpenTo(viewer),
      );

    expect(seenBy(ANNS_CHAT)).toEqual([true, false, false]);
    expect(seenBy(WakeUpPlace.main)).toEqual([true, true, true]);
  });

  it('pauses after three failures in a row, and goes on when somebody resumes it', () => {
    const twice = after(repeating(), 'failed', 'failed');

    expect(after(twice, 'quiet').failures).toBe(0);
    expect(twice.state).toBe('active');

    const paused = twice.countTurns(
      [EndedTurn.of(WakeUpId.of('third'), 'failed')],
      NOON,
    );

    expect(paused.state).toBe('paused');
    expect(paused.nextDueAt).toBeNull();
    expect(kinds(paused)).toEqual(['routine.changed', 'routine.paused']);

    const resumed = paused.resume(NOON, EVERY_MINUTE);

    expect(resumed).toMatchObject({ state: 'active', failures: 0 });
    expect(resumed.nextDueAt).toEqual(minutesAfter(1));
  });

  it('counts the turns since the last one that it counted, and none that ended while it was paused', () => {
    const counted = after(repeating(), 'failed');

    expect(counted.countedWakeUp?.value).toBe('wake_0');
    expect(counted.countTurns([], NOON)).toBe(counted);

    const paused = after(repeating(), 'failed', 'failed', 'failed', 'quiet');

    expect(paused).toMatchObject({ state: 'paused', failures: 3 });
    expect(paused.countedWakeUp?.value).toBe('wake_3');
    expect(kinds(paused)).toEqual(['routine.changed', 'routine.paused']);
  });

  it('asks once whether to go on, after ten turns with nothing to say, when the agent planned it', () => {
    const quiet = Array.from({ length: 11 }, (): WakeUpResult => 'quiet');

    expect(
      kinds(after(repeating(ITSELF), ...quiet)).filter(
        (kind) => kind === 'routine.idle',
      ),
    ).toHaveLength(1);
    expect(kinds(after(repeating(ANN), ...quiet))).not.toContain(
      'routine.idle',
    );
  });

  it('answers an event from outside in a thread of its own, and only one that says all it asks', () => {
    const routine = declared();

    expect(routine.place.trust).toBe('external');
    expect(routine.nextDueAt).toBeNull();
    expect(
      routine.schedule.matches('github.checks.failed', {
        branch: 'main',
        check: 'build',
      }),
    ).toBe(true);
    expect(
      routine.schedule.matches('github.checks.failed', { check: 'build' }),
    ).toBe(false);
    expect(
      routine.schedule.matches('github.checks.passed', { branch: 'main' }),
    ).toBe(false);
  });

  it('is changed and cancelled only in Terraform when Terraform declares it', () => {
    expect(() => declared().change({ task: TASK }, NOON, EVERY_MINUTE)).toThrow(
      RoutineManagedInTerraformError,
    );
    expect(() => declared().cancel(ANN, NOON)).toThrow(
      RoutineManagedInTerraformError,
    );
    expect(declared().cancel(RoutineAuthor.terraform, NOON).isDeleted).toBe(
      true,
    );
  });

  it('follows a newer declaration, and no older or equal one', () => {
    const routine = declared();
    const redeclare = (instruction: string, version: number) =>
      routine.redeclare(waitsFor(instruction), version, NOON, EVERY_MINUTE);

    expect(redeclare('Look again.', 2)).toBe(routine);
    expect(redeclare('Look.', 3)).toBe(routine);
    expect(redeclare('Look again.', 4).task.instruction).toBe('Look again.');
  });

  it('counts a newer declaration that says the same, so that no older one follows it', () => {
    const same = declared().redeclare(waitsFor('Look.'), 5, NOON, EVERY_MINUTE);

    expect(same.declaredIn).toBe(5);
    expect(kinds(same)).toEqual(['routine.changed']);
    expect(same.redeclare(waitsFor('Look again.'), 4, NOON, EVERY_MINUTE)).toBe(
      same,
    );
  });

  it('says which time zone it does not know, also when it has no name', () => {
    const calendar = {
      nextAfter: () => {
        throw new Error('Invalid timezone.');
      },
    };

    expect(() =>
      RoutineSchedule.repeating('0 9 * * *', 'Mars/Base', calendar),
    ).toThrow(/^Mars\/Base isn’t a known time zone/);
    expect(() => RoutineSchedule.repeating('0 9 * * *', ' ', calendar)).toThrow(
      /^An empty name isn’t a known time zone/,
    );
  });

  it('refuses a time that has passed, and a schedule nobody can read', () => {
    expect(() => RoutineSchedule.once(NOON, null, EVERY_MINUTE, NOON)).toThrow(
      /future/,
    );
    expect(() => RoutineSchedule.repeating('soon', null, EVERY_MINUTE)).toThrow(
      /isn’t a valid schedule/,
    );
  });
});

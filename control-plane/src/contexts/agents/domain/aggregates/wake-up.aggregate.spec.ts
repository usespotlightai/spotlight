import { WakeUp } from '@agents/domain/aggregates/wake-up.aggregate';
import { WakeUpNotAdmittedError } from '@agents/domain/exceptions/wake-up-not-admitted.error';
import { WakeUpId } from '@agents/domain/value-objects/wake-up-id.vo';
import { WakeUpPlace } from '@agents/domain/value-objects/wake-up-place.vo';
import {
  causeOf,
  JUNO,
  minutesAfter,
  NOON,
} from '@agents/domain/woken-agent.fake-spec';
import { firstOf } from '@shared-kernel/domain/item-at';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { describe, expect, it } from 'vitest';

const FIRST = RunId.of('run_1');
const SECOND = RunId.of('run_2');

const waiting = () =>
  WakeUp.request({
    id: WakeUpId.of('wake_1'),
    agent: JUNO,
    place: WakeUpPlace.main,
    cause: causeOf('a'),
    at: NOON,
  });

const admitted = () => waiting().admit(0, minutesAfter(1));

const kinds = (wakeUp: WakeUp) => wakeUp.pullEvents().map((each) => each.kind);

const lastOf = (wakeUp: WakeUp) => firstOf(wakeUp.pullEvents().slice(-1));

describe('WakeUp', () => {
  it('gathers causes while it waits, and counts the same occurrence once', () => {
    const joined = waiting()
      .join(causeOf('b'), NOON)
      .join(causeOf('a'), NOON)
      .join(causeOf('b'), NOON);

    expect(joined.causes.map((each) => each.key)).toEqual(['a', 'b']);
  });

  it('asks to be looked at again when a person joins it', () => {
    const tag = causeOf('tag', 'task-tagged');

    expect(kinds(waiting().join(causeOf('b'), NOON))).toHaveLength(1);
    expect(kinds(waiting().join(tag, NOON))).toEqual([
      'wake-up.requested',
      'wake-up.requested',
    ]);
  });

  it('asks to be looked at again when a question joins what may rest', () => {
    const asked = waiting().join(causeOf('asked', 'task-asked'), NOON);

    expect(asked.isOwnWork).toBe(false);
    expect(kinds(asked)).toHaveLength(2);
    expect(
      kinds(
        waiting()
          .join(causeOf('asked', 'task-asked'), NOON)
          .join(causeOf('again', 'task-asked'), NOON),
      ),
    ).toHaveLength(2);
  });

  it('asks to be looked at again when a question joins what a person asked for, as questions have lanes of their own', () => {
    const tagged = waiting().join(causeOf('tag', 'task-tagged'), NOON);

    expect(
      kinds(tagged.join(causeOf('asked', 'task-asked'), NOON)),
    ).toHaveLength(3);
  });

  it('takes the lane of a question only with one, and has none until it is let go', () => {
    const asked = waiting().join(causeOf('asked', 'task-asked'), NOON);

    expect(asked.lane).toBeNull();
    expect(asked.admit(2, NOON).lane).toBe(2);
    expect(admitted().lane).toBe(0);
    expect(() => waiting().admit(1, NOON)).toThrow(
      'cannot take the lane of a question without one',
    );
  });

  it('never looks back in the same run as other work', () => {
    const look = causeOf('look', 'team-task-ended');
    const looking = WakeUp.request({
      id: WakeUpId.of('wake_2'),
      agent: JUNO,
      place: WakeUpPlace.main,
      cause: look,
      at: NOON,
    });

    expect(looking.queue).not.toBe(waiting().queue);
    expect(() => waiting().join(look, NOON)).toThrow(/look back/);
    expect(() => looking.join(causeOf('b'), NOON)).toThrow(/look back/);
    expect(
      looking.join(causeOf('more', 'team-task-ended'), NOON).causes,
    ).toHaveLength(2);
  });

  it('takes no more causes once it may begin', () => {
    expect(() => admitted().join(causeOf('b'), NOON)).toThrow(/while admitted/);
  });

  it('is told with its causes when it may begin', () => {
    expect(lastOf(admitted())).toMatchObject({
      kind: 'wake-up.admitted',
      causes: [{ key: 'a' }],
    });
  });

  it('starts no run before it may begin, or after it ended', () => {
    const ended = admitted().start(FIRST, NOON).end('quiet', NOON);

    for (const each of [waiting(), ended, waiting().refuse('paused', NOON)]) {
      expect(() => each.start(FIRST, NOON)).toThrow(WakeUpNotAdmittedError);
    }
  });

  it('takes a newer run, and stays as it is for the same one', () => {
    const started = admitted().start(FIRST, minutesAfter(2));
    const again = started.start(SECOND, minutesAfter(3));

    expect(started.start(FIRST, minutesAfter(9))).toBe(started);
    expect(again.runId).toBe(SECOND);
    expect(again.movedAt).toEqual(minutesAfter(3));
  });

  it('ends once, with how its run went', () => {
    const ended = admitted().start(FIRST, NOON).end('spoke', minutesAfter(5));

    expect(ended.outcome).toBe('spoke');
    expect(ended.end('failed', NOON)).toBe(ended);
    expect(ended.cancel('conversation-gone', NOON)).toBe(ended);
    expect(ended.lapse({ began: false, at: NOON })).toBe(ended);
    expect(kinds(ended)).toEqual([
      'wake-up.requested',
      'wake-up.admitted',
      'wake-up.ended',
    ]);
  });

  it('is over once it was refused, ended, lapsed or cancelled', () => {
    const started = admitted().start(FIRST, NOON);

    expect(
      [waiting(), admitted(), started].map((each) => each.isClosed),
    ).toEqual([false, false, false]);
    expect(
      [
        waiting().refuse('paused', NOON),
        started.end('spoke', NOON),
        admitted().lapse({ began: false, at: NOON }),
        started.cancel('conversation-gone', NOON),
      ].map((each) => each.isClosed),
    ).toEqual([true, true, true, true]);
  });

  it('lapses only while it is in flight', () => {
    expect(waiting().lapse({ began: false, at: NOON }).state).toBe('waiting');
    expect(admitted().lapse({ began: false, at: NOON }).state).toBe('lapsed');
  });

  it('is cancelled at any time before it ends', () => {
    for (const each of [waiting(), admitted(), admitted().start(FIRST, NOON)]) {
      expect(each.cancel('conversation-gone', NOON).state).toBe('cancelled');
    }
  });

  it('ended late only when it was to answer questions and was cancelled, with or without a run', () => {
    const asked = WakeUp.request({
      id: WakeUpId.of('wake_2'),
      agent: JUNO,
      place: WakeUpPlace.main,
      cause: causeOf('task-asked:task_1:3', 'task-asked'),
      at: NOON,
    }).admit(0, NOON);
    const started = asked.start(FIRST, NOON);

    expect(
      [
        asked.cancel('took-too-long', NOON),
        started.cancel('took-too-long', NOON),
        started,
        started.end('failed', NOON),
        asked.lapse({ began: false, at: NOON }),
        admitted().cancel('conversation-gone', NOON),
      ].map((each) => each.endedLate),
    ).toEqual([true, true, false, false, false, false]);
  });

  it('loses a question that is closed, and goes with the last one', () => {
    const question = causeOf('question', 'task-asked');
    const joined = waiting().join(question, NOON);
    const asked = WakeUp.request({
      id: WakeUpId.of('wake_2'),
      agent: JUNO,
      place: WakeUpPlace.main,
      cause: question,
      at: NOON,
    });

    expect(
      joined.questionClosed('question', NOON).causes.map((each) => each.key),
    ).toEqual(['a']);
    expect(joined.questionClosed('a', NOON)).toBe(joined);
    expect(joined.questionClosed('another', NOON)).toBe(joined);

    for (const each of [asked, asked.admit(1, NOON)]) {
      const gone = each.questionClosed('question', NOON);

      expect(gone.isDeleted).toBe(true);
      expect(lastOf(gone)).toMatchObject({
        kind: 'wake-up.cancelled',
        because: 'question-closed',
      });
    }

    for (const each of [
      asked.admit(1, NOON).start(FIRST, NOON),
      asked.refuse('paused', NOON),
    ]) {
      expect(each.questionClosed('question', NOON)).toBe(each);
    }
  });

  it('is dropped when a task no longer needs what the agent thinks, and holds up no question', () => {
    const asked = WakeUp.request({
      id: WakeUpId.of('wake_2'),
      agent: JUNO,
      place: WakeUpPlace.question('task_1:0'),
      cause: causeOf('view', 'view-asked'),
      at: NOON,
    });

    expect(asked.hasQuestion).toBe(false);
    expect(asked.isOwnWork).toBe(true);
    expect(asked.questionClosed('view', NOON).isDeleted).toBe(true);
  });

  it('asks to be looked at again when its last question is closed, as other work has a lane of its own', () => {
    const joined = waiting()
      .join(causeOf('one', 'task-asked'), NOON)
      .join(causeOf('two', 'task-asked'), NOON);
    const news = (wakeUp: WakeUp) => {
      wakeUp.pullEvents();

      return kinds(wakeUp.questionClosed('two', NOON));
    };

    expect(news(joined)).toEqual([]);
    expect(news(joined.questionClosed('one', NOON))).toEqual([
      'wake-up.requested',
    ]);
    expect(news(joined.questionClosed('one', NOON).admit(1, NOON))).toEqual([]);
  });

  it('goes with its agent without telling anybody more', () => {
    const gone = waiting().delete();

    expect(gone.isDeleted).toBe(true);
    expect(kinds(gone)).toEqual(['wake-up.requested']);
  });
});

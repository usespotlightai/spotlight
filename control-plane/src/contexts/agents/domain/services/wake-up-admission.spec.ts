import { WakeUp } from '@agents/domain/aggregates/wake-up.aggregate';
import { WakeUpAdmission } from '@agents/domain/services/wake-up-admission';
import { WakeUpId } from '@agents/domain/value-objects/wake-up-id.vo';
import type { WakeUpLane } from '@agents/domain/value-objects/wake-up-lane';
import { WakeUpPlace } from '@agents/domain/value-objects/wake-up-place.vo';
import { causeOf, JUNO, NOON } from '@agents/domain/woken-agent.fake-spec';
import { firstOf } from '@shared-kernel/domain/item-at';
import { describe, expect, it } from 'vitest';

const KINDS = {
  question: 'task-asked',
  tag: 'task-tagged',
  other: 'task-ended',
  look: 'team-task-ended',
} as const;

type Kind = keyof typeof KINDS;

const main = WakeUpPlace.main;
const chat = (id: string) => WakeUpPlace.question(id);

const waits = (
  id: string,
  place: WakeUpPlace,
  ...kinds: readonly Kind[]
): WakeUp =>
  kinds.slice(1).reduce(
    (wakeUp, kind) => wakeUp.join(causeOf(`${id} ${kind}`, KINDS[kind]), NOON),
    WakeUp.request({
      id: WakeUpId.of(id),
      agent: JUNO,
      place,
      cause: causeOf(id, KINDS[firstOf(kinds) ?? 'other']),
      at: NOON,
    }),
  );

const goes = (lane: WakeUpLane): WakeUp =>
  waits(
    `in lane ${lane}`,
    chat(`of lane ${lane}`),
    lane === 0 ? 'other' : 'question',
  ).admit(lane, NOON);

describe('WakeUpAdmission.nextOf', () => {
  it.each<{
    rule: string;
    waiting: readonly WakeUp[];
    inFlight: readonly WakeUp[];
    next: readonly [string, WakeUpLane] | null;
  }>([
    {
      rule: 'a question never takes the lane of the other work',
      waiting: [waits('question', main, 'question')],
      inFlight: [goes(1), goes(2), goes(3)],
      next: null,
    },
    {
      rule: 'other work never takes the lane of a question',
      waiting: [waits('other work', main, 'other')],
      inFlight: [goes(0)],
      next: null,
    },
    {
      rule: 'a question that a person waits for too leaves the lane of the other work free',
      waiting: [waits('both', main, 'question', 'tag')],
      inFlight: [goes(1), goes(2)],
      next: ['both', 3],
    },
    {
      rule: 'it takes that lane when all lanes of questions are taken',
      waiting: [waits('both', main, 'question', 'tag')],
      inFlight: [goes(1), goes(2), goes(3)],
      next: ['both', 0],
    },
    {
      rule: 'a question takes a lane that is free again',
      waiting: [waits('question', main, 'question')],
      inFlight: [goes(1), goes(3)],
      next: ['question', 2],
    },
    {
      rule: 'what waits for its chat lets others go',
      waiting: [
        waits('question', chat('of lane 0'), 'question'),
        waits('another', chat('b'), 'question'),
      ],
      inFlight: [goes(0)],
      next: ['another', 1],
    },
    {
      rule: 'what has to wait keeps its chat from those after it',
      waiting: [
        waits('look', main, 'look'),
        waits('question', main, 'question'),
      ],
      inFlight: [goes(1), goes(2), goes(3)],
      next: null,
    },
    {
      rule: 'a person goes first, then a question, then the rest, and a look back last',
      waiting: [
        waits('look', chat('a'), 'look'),
        waits('other work', chat('b'), 'other'),
        waits('question', chat('c'), 'question'),
        waits('tag', chat('d'), 'tag'),
      ],
      inFlight: [],
      next: ['tag', 0],
    },
    {
      rule: 'of two alike, the oldest goes first',
      waiting: [
        waits('first', chat('a'), 'question'),
        waits('second', chat('b'), 'question'),
      ],
      inFlight: [],
      next: ['first', 1],
    },
  ])('$rule', ({ waiting, inFlight, next }) => {
    const found = WakeUpAdmission.nextOf(waiting, inFlight);

    expect(found && [found.wakeUp.id.value, found.lane]).toEqual(next);
  });
});

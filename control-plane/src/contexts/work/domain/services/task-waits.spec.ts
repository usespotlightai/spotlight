import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { MessagedTask } from '@work/domain/services/message-effect';
import { TaskWaits } from '@work/domain/services/task-waits';
import { everybodyActs } from '@work/domain/value-objects/team-actors.fake-spec';
import { TeamStanding } from '@work/domain/value-objects/team-standing.vo';
import { describe, expect, it } from 'vitest';

const ALICE = UserId.of('user_alice');
const BOB = UserId.of('user_bob');
const ADA = UserId.of('user_ada');

const member = TeamStanding.of({
  seesTeam: true,
  actsOnTeam: true,
  memberOfTeam: true,
});
const admin = TeamStanding.of({
  seesTeam: true,
  actsOnTeam: true,
  memberOfTeam: false,
});

const task = (over: Partial<MessagedTask> = {}): MessagedTask => ({
  running: false,
  finished: false,
  atCompleted: false,
  harnessed: true,
  hold: null,
  pending: { assignee: ALICE, ask: null },
  ...over,
});

describe('TaskWaits', () => {
  it('waits for Alice, the assignee, whose message to the task answers it', () => {
    expect(
      TaskWaits.forViewer(task(), {
        person: ALICE,
        team: member,
        actors: everybodyActs,
      }),
    ).toEqual({ waitingForYou: true, yourMessage: 'answer' });
  });

  it('does not wait for Bob, whose message is refused while the task waits for Alice', () => {
    expect(
      TaskWaits.forViewer(task(), {
        person: BOB,
        team: member,
        actors: everybodyActs,
      }),
    ).toEqual({
      waitingForYou: false,
      yourMessage: 'awaits-another',
    });
  });

  it('waits for every member of the team while the task has no assignee, but not for an admin off the team', () => {
    const unassigned = task({ pending: { assignee: null, ask: null } });

    expect(
      TaskWaits.forViewer(unassigned, {
        person: BOB,
        team: member,
        actors: everybodyActs,
      }),
    ).toEqual({ waitingForYou: true, yourMessage: 'answer' });
    expect(
      TaskWaits.forViewer(unassigned, {
        person: ADA,
        team: admin,
        actors: everybodyActs,
      }),
    ).toEqual({ waitingForYou: false, yourMessage: 'awaits-another' });
  });

  it('tells what a message to a running task does: it answers the run waiting on Alice, and cannot give an approval (R8-7)', () => {
    expect(
      TaskWaits.forViewer(task({ running: true }), {
        person: ALICE,
        team: member,
        actors: everybodyActs,
      }).yourMessage,
    ).toBe('answer');
    expect(
      TaskWaits.forViewer(
        task({
          running: true,
          pending: {
            assignee: ALICE,
            ask: {
              approval: { open: true, askedOf: ALICE },
              connectionAsk: null,
            },
          },
        }),
        { person: ALICE, team: member, actors: everybodyActs },
      ).yourMessage,
    ).toBe('awaits-decision');
  });

  it('waits for nobody while nothing is asked, and a message to the task holds nothing, from a member or an admin off the team', () => {
    const quiet = task({ pending: null });

    expect(
      TaskWaits.forViewer(quiet, {
        person: BOB,
        team: member,
        actors: everybodyActs,
      }),
    ).toEqual({
      waitingForYou: false,
      yourMessage: 'message',
    });
    expect(
      TaskWaits.forViewer(quiet, {
        person: ADA,
        team: admin,
        actors: everybodyActs,
      }),
    ).toEqual({
      waitingForYou: false,
      yourMessage: 'message',
    });
  });

  it('sends a task finished at a work station back to it with a message to the task', () => {
    expect(
      TaskWaits.forViewer(task({ pending: null, finished: true }), {
        person: ADA,
        team: admin,
        actors: everybodyActs,
      }),
    ).toEqual({ waitingForYou: false, yourMessage: 'reopens' });
  });
});

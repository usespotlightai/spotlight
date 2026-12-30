import { partial } from '@shared-kernel/domain/partial.fake-spec';
import {
  actingAs,
  LINE,
  PEOPLE,
  RANK,
  START,
  stationAt,
} from '@work/domain/aggregates/delivery-tasks.fake-spec';
import { Task } from '@work/domain/aggregates/task.aggregate';
import type { TaskNote } from '@work/domain/entities/task-note.entity';
import { AgentTurns, type Closing } from '@work/domain/services/agent-turns';
import { AgentStart } from '@work/domain/value-objects/agent-start.vo';
import { NotePosition } from '@work/domain/value-objects/note-position.vo';
import { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { TeamMembers } from '@work/domain/value-objects/team-members.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { describe, expect, it } from 'vitest';

const JUNO = SpeakingAgent.of({ id: 'agent_1', name: 'Juno' });
const MILO = SpeakingAgent.of({ id: 'agent_2', name: 'Milo' });

const minute = (at: number): Date => new Date(+START + at * 60_000);

const said = (voice: Voice, at: number) => ({
  line: LINE,
  body: TaskNoteBody.of('Which table?'),
  at: minute(at),
  voice,
});

const tagged = (task: Task, at: number, agents = [JUNO, MILO]): Task =>
  task.tagAgents(
    agents,
    said(Voice.person(PEOPLE.maya), at),
    actingAs(PEOPLE.maya),
    TeamMembers.of([PEOPLE.maya]),
  );

const takenBy = (agent: SpeakingAgent, task: Task, at: number): Task =>
  task.takenOver(said(Voice.agent(agent), at));

// It is asked at 2. Both agents were tagged before.
const askedFirst = (agent: SpeakingAgent): Task =>
  tagged(
    Task.add({
      line: LINE,
      at: stationAt('implementation').id,
      title: TaskTitle.of('Fix the login'),
      rank: RANK,
      startedByAgent: AgentStart.onItsOwn(agent),
      now: START,
      newId: () => 'task_1',
    }),
    1,
  ).askedAbout(said(Voice.station(), 2), null);

const backToPeople = (task: Task, at: number): Task =>
  task.leftToPeople(NotePosition.of(1), minute(at), 'paused');

describe('AgentTurns', () => {
  it.each<[string, Task, number, boolean, boolean]>([
    ['that the task asked', askedFirst(JUNO), 2, true, false],
    [
      'that takes the task over again itself',
      takenBy(JUNO, askedFirst(JUNO), 3),
      2,
      true,
      false,
    ],
    [
      'that takes it from the one that was asked',
      takenBy(JUNO, askedFirst(MILO), 3),
      3,
      false,
      true,
    ],
    [
      'that takes it back',
      takenBy(JUNO, takenBy(MILO, askedFirst(JUNO), 3), 4),
      4,
      false,
      true,
    ],
    [
      'that takes it from one that a person handed it to',
      takenBy(
        JUNO,
        takenBy(MILO, tagged(backToPeople(askedFirst(MILO), 3), 4, [MILO]), 5),
        6,
      ),
      6,
      false,
      true,
    ],
    [
      'that a person handed it back to',
      takenBy(JUNO, tagged(backToPeople(askedFirst(JUNO), 3), 4), 5),
      5,
      true,
      true,
    ],
    [
      'that a person handed it to after another one had it',
      takenBy(JUNO, tagged(backToPeople(askedFirst(MILO), 3), 4), 5),
      5,
      true,
      true,
    ],
  ])(
    'knows since when an agent %s has it',
    (_name, task, since, isAskedFor, isTakenOver) => {
      expect(AgentTurns.of(task, JUNO.id)).toMatchObject({
        since: minute(since),
        isAskedFor,
        isTakenOver,
      });
      expect(AgentTurns.of(task, MILO.id)).toBeNull();
    },
  );

  it('leaves out what another agent said just before the task asked, also at the same time', () => {
    const { openAsk, firstResponder, notes } = takenBy(
      JUNO,
      askedFirst(JUNO),
      3,
    );

    expect(
      AgentTurns.of(
        {
          openAsk,
          firstResponder,
          notes: [
            partial<TaskNote>({
              position: NotePosition.of(0),
              at: minute(2),
              voice: Voice.agent(MILO),
            }),
            ...notes,
          ],
        },
        JUNO.id,
      ),
    ).toMatchObject({ since: minute(2), isAskedFor: true });
  });

  it('takes the agent that has a question for the one it went to where nobody noted that', () => {
    const { firstResponder, notes } = askedFirst(JUNO);

    expect(
      AgentTurns.of(
        {
          openAsk: partial<TaskNote>({ at: minute(2), askedFirst: null }),
          firstResponder,
          notes,
        },
        JUNO.id,
      )?.isAskedFor,
    ).toBe(true);
  });

  it.each<[string, boolean, Closing, Closing, readonly Closing[], boolean]>([
    ['its wake-up was before', true, 'open', minute(1), [null], true],
    ['its wake-up is still to be asked for', true, 'open', null, [], false],
    ['its wake-up waits or runs', true, 'open', 'open', [], false],
    ['its wake-up ended in this turn', true, 'open', minute(5), [], false],
    ['a tag is still to come', true, 'open', minute(1), ['open'], false],
    ['the tag was over before', true, minute(1), minute(1), [], false],
    ['nobody asked it', false, 'open', null, [null], true],
    ['it took it back', false, minute(5), minute(3), [minute(1)], true],
    ['its old wake-up runs', false, 'open', 'open', [], false],
    ['nobody asked it, and a tag waits', false, 'open', null, ['open'], false],
  ])(
    'says whether the question lies around when %s',
    (_name, isAskedFor, tag, first, others, isLying) => {
      const turn = AgentTurns.of(askedFirst(JUNO), JUNO.id);

      if (!turn) {
        throw new Error('Juno has no question');
      }

      expect(
        AgentTurns.isLeftLying({ ...turn, isAskedFor }, { tag, first, others }),
      ).toBe(isLying);
    },
  );
});

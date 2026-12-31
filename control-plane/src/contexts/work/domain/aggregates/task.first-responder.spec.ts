import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { instanceOf } from '@shared-kernel/domain/instance-of.fake-spec';
import { itemAt } from '@shared-kernel/domain/item-at';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { RunFailureCode } from '@shared-kernel/domain/value-objects/run-failure-code';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import {
  actingAs,
  askingApproval,
  LINE,
  openFrom,
  PEOPLE,
  START,
} from '@work/domain/aggregates/delivery-tasks.fake-spec';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { TaskNote } from '@work/domain/entities/task-note.entity';
import { TaskAgentAnswerCorrected } from '@work/domain/events/task-agent-answer-corrected.event';
import { TaskAgentSpoke } from '@work/domain/events/task-agent-spoke.event';
import { TaskAgentsTagged } from '@work/domain/events/task-agents-tagged.event';
import { TaskAnsweredByAgent } from '@work/domain/events/task-answered-by-agent.event';
import { TaskAskLeftToPeople } from '@work/domain/events/task-ask-left-to-people.event';
import { TaskAskedAgent } from '@work/domain/events/task-asked-agent.event';
import { TaskAsked } from '@work/domain/events/task-asked.event';
import { TaskQuestionTaken } from '@work/domain/events/task-question-taken.event';
import { TaskToldAgent } from '@work/domain/events/task-told-agent.event';
import { InvalidTaskTransitionError } from '@work/domain/exceptions/invalid-task-transition.error';
import { AgentStart } from '@work/domain/value-objects/agent-start.vo';
import { Anchor } from '@work/domain/value-objects/anchor.vo';
import { ConnectionAsk } from '@work/domain/value-objects/connection-ask.vo';
import {
  FIRST_RESPONSE_MS,
  FirstResponder,
} from '@work/domain/value-objects/first-responder.vo';
import { HarnessSession } from '@work/domain/value-objects/harness-session.vo';
import { HoldId } from '@work/domain/value-objects/hold-id.vo';
import { IntegrationName } from '@work/domain/value-objects/integration-name.vo';
import { NotePosition } from '@work/domain/value-objects/note-position.vo';
import { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';
import type { SpotlightQuestion } from '@work/domain/value-objects/spotlight-question';
import { TaskFailure } from '@work/domain/value-objects/task-failure.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskOrigin } from '@work/domain/value-objects/task-origin.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { TeamActors } from '@work/domain/value-objects/team-actors.vo';
import { TeamMembers } from '@work/domain/value-objects/team-members.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { describe, expect, it } from 'vitest';

const JUNO = SpeakingAgent.of({ id: 'agent_juno', name: 'Juno' });
const MILO = SpeakingAgent.of({ id: 'agent_milo', name: 'Milo' });
const WORKS = LINE.stations.find((each) => each.harness) ?? LINE.backlog;

const taskOf = (startedByAgent: SpeakingAgent | null) => {
  let next = 0;

  return Task.add({
    line: LINE,
    at: WORKS.id,
    title: TaskTitle.of('Fix the login'),
    rank: TaskRank.of('i'),
    startedByAgent: startedByAgent && AgentStart.onItsOwn(startedByAgent),
    now: START,
    newId: () => `task_${next++}`,
  });
};

const said = (words: string, voice: Voice) => ({
  line: LINE,
  body: TaskNoteBody.of(words),
  at: START,
  voice,
});

const lastOf = <T>(items: readonly T[]): T | undefined =>
  itemAt(items, items.length - 1);

const asking = (task: Task) =>
  task.askedAbout(said('Which table?', Voice.station()), null);

describe('Task with an agent that follows it', () => {
  it('asks the agent that started it before it asks people', () => {
    const task = asking(taskOf(JUNO));

    expect(task.openedFrom.agent).toEqual(JUNO);
    expect(task.firstResponder?.is(JUNO.id)).toBe(true);
    expect(task.firstResponder?.until).toEqual(
      new Date(+START + FIRST_RESPONSE_MS),
    );
    expect(
      task.pullEvents().filter((event) => event instanceof TaskAskedAgent),
    ).toHaveLength(1);
  });

  it('asks people at once when no agent follows it', () => {
    expect(asking(taskOf(null)).firstResponder).toBeNull();
  });

  it('goes on with the answer of its agent, in the agent’s own voice', () => {
    const answered = asking(taskOf(JUNO)).answeredByAgent(
      said('The users table.', Voice.agent(JUNO)),
    );

    expect(answered.waitsOnAQuestion).toBe(false);
    expect(answered.firstResponder).toBeNull();
    expect(answered.assignee).toBeNull();
    expect(lastOf(answered.notes)).toMatchObject({
      kind: 'answered',
      isNewsToTheAgent: true,
      voice: { kind: 'agent', agent: JUNO },
    });
  });

  it('asks the default agent of its line first, unless an agent has the task already', () => {
    const lined = asking(taskOf(null).followedForLine(JUNO));
    const own = taskOf(MILO).followedForLine(JUNO);

    expect(lined.firstResponder?.is(JUNO.id)).toBe(true);
    expect(lined.ownAgent).toBeNull();
    expect(lined.followerOnlyAnswers).toBe(false);
    expect(lined.endsQuietly).toBe(true);
    expect(own.followerOnlyAnswers).toBe(false);
    expect(own.follower).toEqual(MILO);
    expect(own.ownAgent).toEqual(MILO);
  });

  it('is an agent’s own once a person gives it to that agent', () => {
    const lined = taskOf(null).followedForLine(JUNO);

    expect(lined.handedTo(MILO, START).ownAgent).toEqual(MILO);
    expect(lined.handedTo(JUNO, START).ownAgent).toEqual(JUNO);
    expect(lined.handedTo(JUNO, START).followerOnlyAnswers).toBe(false);
  });

  it('does not become the own task of the default agent of its line when that agent takes it over on its own', () => {
    const lined = asking(taskOf(null).followedForLine(JUNO));
    const taken = lined.takenOver(said('I take it.', Voice.agent(JUNO)));

    expect(taken.follower).toEqual(JUNO);
    expect(taken.ownAgent).toBeNull();
    expect(taken.firstResponder?.is(JUNO.id)).toBe(true);
    expect(taken.firstResponder?.until).toEqual(lined.firstResponder?.until);
  });

  it('is not taken over by the default agent of its line when text from outside led to it', () => {
    const lined = Task.rehydrate({
      ...taskOf(null),
      isLedFromOutside: true,
    }).followedForLine(JUNO);

    expect(lined.followerOnlyAnswers).toBe(true);
    expect(() =>
      lined.takenOver(said('I take it.', Voice.agent(JUNO))),
    ).toThrow(InvalidTaskTransitionError);
  });

  it('lets its agent only answer when nobody recorded what led to it', () => {
    const task = Task.rehydrate({ ...taskOf(null), isLedFromOutside: null });

    expect(task.isLedFromOutside).toBeNull();
    expect(task.tellsTextFromOutside).toBe(true);
    expect(task.followedForLine(JUNO).followerOnlyAnswers).toBe(true);
  });

  it('cannot be followed for its line by nobody', () => {
    expect(() =>
      Task.rehydrate({ ...taskOf(null), isFollowedForLine: true }),
    ).toThrow(InconsistentStateError);
  });

  it('takes no answer from an agent that does not follow it, or when it asks nothing', () => {
    const answer = said('The users table.', Voice.agent(MILO));

    expect(() => asking(taskOf(JUNO)).answeredByAgent(answer)).toThrow(
      InvalidTaskTransitionError,
    );
    expect(() =>
      taskOf(JUNO).answeredByAgent(said('Yes', Voice.agent(JUNO))),
    ).toThrow(InvalidTaskTransitionError);
  });

  it('takes no answer of its agent while a person holds the task, or for a connection', () => {
    const answer = said('The users table.', Voice.agent(JUNO));
    const works = taskOf(JUNO).assignRun(RunId.of('run_0'), LINE);
    const held = asking(
      works.heldOnMessage(
        null,
        {
          id: HoldId.of('hold_1'),
          members: TeamMembers.of([PEOPLE.maya]),
          line: LINE,
          currentRunStarted: true,
          at: START,
        },
        said('Wait.', Voice.person(PEOPLE.maya)),
        works.stationId,
        actingAs(PEOPLE.maya),
      ),
    );
    const run = RunId.of('run_1');
    const { task: connecting } = taskOf(JUNO)
      .assignRun(run, LINE)
      .askToConnect(
        run,
        said('Connect Linear.', Voice.station(run)),
        ConnectionAsk.of({
          teamId: LINE.teamId,
          integration: IntegrationName.of('linear'),
          providedBy: 'Linear',
          personId: PEOPLE.maya,
        }),
      );

    expect(held.onHold).toBe(true);
    expect(held.waitsOnAQuestion).toBe(true);
    expect(held.firstResponder).toBeNull();
    expect(connecting.awaitingReview).toBe(true);

    for (const task of [held, connecting]) {
      expect(() => task.answeredByAgent(answer)).toThrow(
        InvalidTaskTransitionError,
      );
    }
  });

  it('waits for people once its agent passes the question on, with what it found', () => {
    const passed = asking(taskOf(JUNO)).passedToPeople(
      said('I would take the users table.', Voice.agent(JUNO)),
    );

    expect(passed.waitsOnAQuestion).toBe(true);
    expect(passed.firstResponder).toBeNull();
    expect(
      instanceOf(
        TaskAskLeftToPeople,
        passed
          .pullEvents()
          .find((event) => event instanceof TaskAskLeftToPeople),
      ).ask,
    ).toEqual(NotePosition.of(0));
  });

  it('keeps its newer question when its agent passes on an older one', () => {
    const older = asking(taskOf(JUNO));
    const words = said('I would take the users table.', Voice.agent(JUNO));
    const newer = asking(
      older.answerAs(
        actingAs(PEOPLE.maya),
        openFrom(older),
        said('Users.', Voice.person(PEOPLE.maya)),
      ),
    );

    newer.pullEvents();

    const told = newer.passedToPeople(words, NotePosition.of(0));

    expect(told.firstResponder).toBe(newer.firstResponder);
    expect(told.answerDenied(JUNO.id, START)).toBeNull();
    expect(told.pullEvents().map(({ kind }) => kind)).toEqual([
      'task.noted',
      'task.agent-spoke',
    ]);
    expect(
      newer.passedToPeople(words, newer.openAsk?.position).firstResponder,
    ).toBeNull();
  });

  describe('what it tells others about who had the question', () => {
    const LATER = new Date(+START + 60_000);
    const told = (task: Task) =>
      task.pullEvents().flatMap((event): object[] => {
        if (event instanceof TaskAsked) {
          return [{ asked: event.at, agentFirst: event.agentFirst }];
        }
        if (event instanceof TaskAskLeftToPeople) {
          return [
            { left: event.askedAt, at: event.at, because: event.because },
          ];
        }
        if (event instanceof TaskAnsweredByAgent) {
          return [{ answered: event.askedAt, at: event.at }];
        }
        if (event instanceof TaskQuestionTaken) {
          return [{ took: event.askedAt, at: event.at }];
        }

        return event instanceof TaskAgentAnswerCorrected
          ? [{ corrected: event.askedAt, at: event.at }]
          : [];
      });
    const later = (words: string, voice: Voice) => ({
      ...said(words, voice),
      at: LATER,
    });

    it('says that the agent has it first, only when it does', () => {
      const run = RunId.of('run_1');

      expect(told(asking(taskOf(JUNO)))).toEqual([
        { asked: START, agentFirst: true },
      ]);
      expect(told(asking(taskOf(null)))).toEqual([
        { asked: START, agentFirst: false },
      ]);
      expect(
        told(
          taskOf(JUNO)
            .assignRun(run, LINE)
            .askToConnect(
              run,
              said('Connect Linear.', Voice.station(run)),
              ConnectionAsk.of({
                teamId: LINE.teamId,
                integration: IntegrationName.of('linear'),
                providedBy: 'Linear',
                personId: PEOPLE.maya,
              }),
            ).task,
        ),
      ).toEqual([{ asked: START, agentFirst: false }]);
    });

    it('says when the question it asked was left to people', () => {
      expect(
        told(
          asking(taskOf(JUNO)).passedToPeople(
            later('Ask a person.', Voice.agent(JUNO)),
          ),
        ),
      ).toEqual([
        { asked: START, agentFirst: true },
        { left: START, at: LATER, because: 'passed-on' },
      ]);
    });

    it('says why, and that the agent was too late once its time is over', () => {
      const task = asking(taskOf(JUNO));
      const over = new Date(+START + FIRST_RESPONSE_MS);
      const why = (left: Task) =>
        left
          .pullEvents()
          .flatMap((event) =>
            event instanceof TaskAskLeftToPeople ? [event.because] : [],
          );
      const leaving = (at: Date): readonly (readonly [Task, string])[] => {
        const words = { ...said('Ask a person.', Voice.agent(JUNO)), at };

        return [
          [task.passedToPeople(words), 'passed-on'],
          [task.runStoppedByAPerson(at), 'stopped'],
          [task.leftBy(JUNO.id, NotePosition.of(0), at, 'paused'), 'paused'],
        ];
      };

      for (const [left, because] of leaving(new Date(+over - 1))) {
        expect(why(left)).toEqual([because]);
      }

      for (const [left] of leaving(over)) {
        expect(why(left)).toEqual(['too-late']);
      }
    });

    it('says that an agent answered, and that a person corrected it', () => {
      const corrected = asking(taskOf(JUNO))
        .answeredByAgent(later('The users table.', Voice.agent(JUNO)))
        .corrected(
          {
            ...said('No, accounts.', Voice.person(PEOPLE.maya)),
            at: new Date(+LATER + 1),
          },
          actingAs(PEOPLE.maya),
          TeamMembers.of([PEOPLE.maya]),
        );

      expect(told(corrected)).toEqual([
        { asked: START, agentFirst: true },
        { answered: START, at: LATER },
        { corrected: START, at: new Date(+LATER + 1) },
      ]);
    });

    it('names the question that the agent answered, also when the task asks another one by then', () => {
      const askedAgain = asking(taskOf(JUNO))
        .answeredByAgent(later('The users table.', Voice.agent(JUNO)))
        .askedAbout(later('Which column?', Voice.station()), null)
        .corrected(
          later('No, accounts.', Voice.person(PEOPLE.maya)),
          actingAs(PEOPLE.maya),
          TeamMembers.of([PEOPLE.maya]),
        );

      expect(told(askedAgain)).toContainEqual({ corrected: START, at: LATER });
    });

    it('says that people have a question from the start when the task is on hold', () => {
      const works = taskOf(JUNO).assignRun(RunId.of('run_0'), LINE);

      expect(
        told(
          asking(
            works.heldOnMessage(
              null,
              {
                id: HoldId.of('hold_1'),
                members: TeamMembers.of([PEOPLE.maya]),
                line: LINE,
                currentRunStarted: true,
                at: START,
              },
              said('Wait.', Voice.person(PEOPLE.maya)),
              works.stationId,
              actingAs(PEOPLE.maya),
            ),
          ),
        ),
      ).toEqual([{ asked: START, agentFirst: false }]);
    });

    describe('when the question ends while its agent has it', () => {
      const RUN = RunId.of('run_1');
      const from = (task: Task) =>
        task.openConversation?.from ?? NotePosition.of(0);
      const waiting = (follower: SpeakingAgent | null) =>
        taskOf(follower)
          .assignRun(RUN, LINE)
          .recordSession(
            RUN,
            HarnessSession.of('session_1'),
            RunnerId.of('r_1'),
          )
          .askedAbout(said('Which table?', Voice.station(RUN)), RUN);
      const answer = (task: Task) =>
        task.answerAs(
          actingAs(PEOPLE.maya),
          from(task),
          later('Accounts.', Voice.person(PEOPLE.maya)),
        );
      const resolve = (task: Task) =>
        task.resolveAs(
          actingAs(PEOPLE.maya),
          from(task),
          later('Resolved.', Voice.person(PEOPLE.maya)),
        );
      const reaction = (task: Task, voice: Voice) =>
        task.reactTo(
          {
            kind: 'answers',
            line: LINE,
            to: from(task),
            body: TaskNoteBody.of('Accounts.'),
            anchor: null,
            aside: null,
          },
          {
            at: LATER,
            voice,
            fromOutside: true,
            attachments: [],
            ranksAtDestination: [],
            members: TeamMembers.of([PEOPLE.maya]),
          },
        ) ?? task;
      const moved = (task: Task) =>
        task.moveTo(
          LINE,
          LINE.backlog.id,
          TaskRank.of('i'),
          later('Moved.', Voice.station()),
          { mover: PEOPLE.maya, reason: null },
        );

      const byAPerson: Readonly<Record<string, (task: Task) => Task>> = {
        'answers it': answer,
        'resolves it': resolve,
        'moves the task': moved,
        'starts the run over': (task) =>
          task.startOver(LINE, later('Started over.', Voice.station())),
        'answers it from another tool': (task) =>
          reaction(task, Voice.world(PEOPLE.maya)),
      };
      const byNobody: Readonly<Record<string, (task: Task) => Task>> = {
        'a rule of the line moves the task': (task) =>
          task.react(
            LINE,
            LINE.completed.id,
            TaskRank.of('i'),
            later('Merged.', Voice.world(PEOPLE.maya)),
          ),
        'somebody without an account answers from another tool': (task) =>
          reaction(task, Voice.world()),
        'its agent answers': (task) =>
          task.answeredByAgent(later('Accounts.', Voice.agent(JUNO))),
      };

      it.each(Object.entries(byAPerson))(
        'says that a person took it: a person %s',
        (_how, end) => {
          const taken = told(end(waiting(JUNO)));

          expect(taken.filter((each) => 'took' in each)).toEqual([
            { took: START, at: LATER },
          ]);
        },
      );

      it.each(Object.entries(byNobody))(
        'does not say that a person took it: %s',
        (_how, end) => {
          const ended = end(waiting(JUNO));

          expect(ended.firstResponder).toBeNull();
          expect(told(ended).filter((each) => 'took' in each)).toEqual([]);
        },
      );

      it.each(Object.entries(byAPerson))(
        'says nothing of a question that people had already: a person %s',
        (_how, end) => {
          for (const task of [
            waiting(null),
            waiting(JUNO).leftToPeople(null, START, 'said-nothing'),
          ]) {
            expect(told(end(task)).filter((each) => 'took' in each)).toEqual(
              [],
            );
          }
        },
      );

      it('says that a person took it when a correction of the answer before ends it', () => {
        const corrected = asking(taskOf(JUNO))
          .answeredByAgent(said('The users table.', Voice.agent(JUNO)))
          .askedAbout(
            {
              ...said('Which column?', Voice.station()),
              at: new Date(+START + 1),
            },
            null,
          )
          .corrected(
            later('No, accounts.', Voice.person(PEOPLE.maya)),
            actingAs(PEOPLE.maya),
            TeamMembers.of([PEOPLE.maya]),
          );

        expect(told(corrected)).toContainEqual({
          took: new Date(+START + 1),
          at: LATER,
        });
      });

      it('says it once, and leaves the question to people once a person reopens it', () => {
        const resolved = resolve(waiting(JUNO));
        const reopened = resolved.reopenAs(
          actingAs(PEOPLE.maya),
          NotePosition.of(0),
          later('Reopened.', Voice.person(PEOPLE.maya)),
        );

        expect(reopened.waitsOnAQuestion).toBe(true);
        expect(reopened.firstResponder).toBeNull();
        expect(
          told(answer(reopened)).filter((each) => 'took' in each),
        ).toHaveLength(1);
      });

      it('says that a person took it after its agent had left it and got it again', () => {
        const again = waiting(JUNO)
          .leftToPeople(null, START, 'said-nothing')
          .handedTo(MILO, START);

        expect(again.firstResponder?.is(MILO.id)).toBe(true);
        expect(told(answer(again))).toContainEqual({ took: START, at: LATER });
      });
    });
  });

  it('says that its agent spoke, whatever it said', () => {
    const task = asking(taskOf(JUNO));
    const words = said('Users.', Voice.agent(JUNO));

    for (const spoken of [
      task.answeredByAgent(words),
      task.passedToPeople(words),
      task.takenOver(words),
    ]) {
      expect(
        spoken
          .pullEvents()
          .flatMap((event) =>
            event instanceof TaskAgentSpoke ? [event.said] : [],
          ),
      ).toEqual([NotePosition.of(1)]);
    }
  });

  it('leaves only the question it is told to leave, and only once', () => {
    const task = asking(taskOf(JUNO));

    expect(task.leftToPeople(NotePosition.of(7), START, 'said-nothing')).toBe(
      task,
    );

    const left = task.leftToPeople(NotePosition.of(0), START, 'said-nothing');

    expect(left.firstResponder).toBeNull();
    expect(left.leftToPeople(null, START, 'said-nothing')).toBe(left);
  });

  it('lets a person answer first', () => {
    const task = asking(taskOf(JUNO));
    const from = task.openConversation?.from ?? NotePosition.of(0);
    const answered = task.answerAs(
      actingAs(PEOPLE.maya),
      from,
      said('The accounts table.', Voice.person(PEOPLE.maya)),
    );

    expect(answered.firstResponder).toBeNull();
    expect(answered.waitsOnAQuestion).toBe(false);
  });

  it('gives an agent the question that is open when a person hands the task over', () => {
    const handed = asking(taskOf(null)).handedTo(MILO, START);

    expect(handed.follower).toEqual(MILO);
    expect(handed.firstResponder?.is(MILO.id)).toBe(true);
    expect(handed.openedFrom.kind).toBe('person');
  });

  it('remembers in its origin which agent started it', () => {
    const origin = TaskOrigin.agent(
      SpeakingAgent.of({ id: 'agent_1', name: 'Ops: nights' }),
      true,
    );

    expect(TaskOrigin.decode(origin.encoded).isAgentsOwn).toBe(true);
    expect(TaskOrigin.decode(origin.encoded).agent).toEqual(
      SpeakingAgent.of({ id: 'agent_1', name: 'Ops: nights' }),
    );
    expect(origin.agent?.id).toEqual(AgentId.of('agent_1'));
    expect(WorkspaceId.of('ws_1').equals(taskOf(JUNO).workspaceId)).toBe(true);
  });
});

describe('Task whose run a person stopped', () => {
  const MEMBERS = TeamMembers.of([PEOPLE.maya]);
  const stopped = (task: Task) =>
    task.askedAbout(
      { ...said('A person stopped the run.', Voice.station()), stopped: true },
      null,
    );
  const tagged = (task: Task, agent: SpeakingAgent) =>
    task.tagAgents(
      [agent],
      said('Go on with it.', Voice.person(PEOPLE.maya)),
      actingAs(PEOPLE.maya),
      MEMBERS,
    );
  const answer = (agent: SpeakingAgent) =>
    said('The users table.', Voice.agent(agent));
  const told = (task: Task) =>
    task
      .pullEvents()
      .flatMap((event) =>
        event instanceof TaskToldAgent
          ? [[event.agent.value, event.what, event.note.value]]
          : [],
      );

  it('asks people at once, and tells its agent once without asking it', () => {
    const task = stopped(taskOf(JUNO));
    const events = task.pullEvents();

    expect(task.firstResponder).toBeNull();
    expect(events.filter((each) => each instanceof TaskAskedAgent)).toEqual([]);
    expect(
      events.filter((each) => each instanceof TaskToldAgent),
    ).toMatchObject([{ agent: JUNO.id, what: 'stopped', note: { value: 0 } }]);
    expect(told(stopped(taskOf(null)))).toEqual([]);
  });

  it('takes no answer of an agent, not even once it takes the task over', () => {
    const task = stopped(taskOf(JUNO));
    const taken = task.takenOver(said('Mine.', Voice.agent(JUNO)));

    expect(() => task.answeredByAgent(answer(JUNO))).toThrow(
      /A person stopped its run/,
    );
    expect(taken.firstResponder).toBeNull();
    expect(() => taken.answeredByAgent(answer(JUNO))).toThrow(
      InvalidTaskTransitionError,
    );
  });

  it('still lets its agent advise people', () => {
    const advised = stopped(taskOf(JUNO)).passedToPeople(answer(JUNO));

    expect(advised.waitsOnAQuestion).toBe(true);
    expect(advised.notes).toHaveLength(2);
  });

  it('takes the answer of the very agent that a person tagged after the stop', () => {
    const task = tagged(stopped(taskOf(JUNO)), MILO);

    expect(task.answeredByAgent(answer(MILO)).waitsOnAQuestion).toBe(false);
    expect(
      task.takenOver(said('Mine.', Voice.agent(MILO))).firstResponder?.agent,
    ).toEqual(MILO);
    expect(() => task.answeredByAgent(answer(JUNO))).toThrow(
      InvalidTaskTransitionError,
    );
    expect(() =>
      stopped(tagged(taskOf(JUNO), MILO)).answeredByAgent(answer(MILO)),
    ).toThrow(InvalidTaskTransitionError);
  });

  it('takes the question that already waits away from its agent', () => {
    const waiting = tagged(asking(taskOf(JUNO)), MILO);

    waiting.pullEvents();

    const held = waiting.runStoppedByAPerson(START);
    const left = held
      .pullEvents()
      .filter((each) => each instanceof TaskAskLeftToPeople);

    expect(held.firstResponder).toBeNull();
    expect(left).toHaveLength(1);
    expect(told(waiting.runStoppedByAPerson(START))).toEqual([
      [JUNO.id.value, 'stopped', 0],
    ]);

    for (const agent of [JUNO, MILO]) {
      expect(() => held.answeredByAgent(answer(agent))).toThrow(
        InvalidTaskTransitionError,
      );
      expect(
        tagged(held, agent).answeredByAgent(answer(agent)).waitsOnAQuestion,
      ).toBe(false);
    }
  });

  it('says that people have the question of a stopped run from the moment it is asked', () => {
    expect(
      stopped(taskOf(JUNO))
        .pullEvents()
        .flatMap((event) =>
          event instanceof TaskAsked ? [event.agentFirst] : [],
        ),
    ).toEqual([false]);
  });

  it('says that people have the question of its agent from the stop of the run that waits for it', () => {
    const stoppedAt = new Date(+START + 60_000);

    expect(
      asking(taskOf(JUNO))
        .runStoppedByAPerson(stoppedAt)
        .pullEvents()
        .flatMap((event): object[] =>
          event instanceof TaskAsked
            ? [{ asked: event.at, agentFirst: event.agentFirst }]
            : event instanceof TaskAskLeftToPeople
              ? [{ left: event.askedAt, at: event.at }]
              : [],
        ),
    ).toEqual([
      { asked: START, agentFirst: true },
      { left: START, at: stoppedAt },
    ]);
  });

  it('counts only a tag after the last stop', () => {
    const again = tagged(stopped(taskOf(JUNO)), JUNO).runStoppedByAPerson(
      START,
    );

    expect(() => again.answeredByAgent(answer(JUNO))).toThrow(
      InvalidTaskTransitionError,
    );
  });

  it('takes the answer of each agent that a person tagged in one note', () => {
    const both = stopped(taskOf(null)).tagAgents(
      [JUNO, MILO],
      said('Look at it, both of you.', Voice.person(PEOPLE.maya)),
      actingAs(PEOPLE.maya),
      MEMBERS,
    );

    for (const agent of [JUNO, MILO]) {
      expect(both.answeredByAgent(answer(agent)).waitsOnAQuestion).toBe(false);
    }
  });

  it('asks its agent first again on a new question after a person closed the stopped one', () => {
    const closed = stopped(taskOf(JUNO)).resolveAs(
      actingAs(PEOPLE.maya),
      NotePosition.of(0),
      said('Not needed.', Voice.person(PEOPLE.maya)),
    );

    expect(asking(closed).firstResponder?.is(JUNO.id)).toBe(true);
  });

  it('changes nothing on a task that waits for nobody', () => {
    const task = taskOf(JUNO);

    expect(task.runStoppedByAPerson(START)).toBe(task);
  });

  it('asks its agent first again on the next question after a person answered', () => {
    const answered = stopped(taskOf(JUNO)).answerAs(
      actingAs(PEOPLE.maya),
      NotePosition.of(0),
      said('Go on.', Voice.person(PEOPLE.maya)),
    );
    const next = asking(answered);

    expect(next.firstResponder?.is(JUNO.id)).toBe(true);
    expect(next.answeredByAgent(answer(JUNO)).waitsOnAQuestion).toBe(false);
  });
});

describe('Task that limits what agents answer', () => {
  const MEMBERS = TeamMembers.of([PEOPLE.maya]);
  const minute = (n: number) => new Date(+START + n * 60_000);
  const by = (agent: SpeakingAgent, at = START) => ({
    ...said('Go on.', Voice.agent(agent)),
    at,
  });
  const byMaya = said('No, the other one.', Voice.person(PEOPLE.maya));
  const maya = actingAs(PEOPLE.maya);
  const answered = (task: Task, times = 1): Task =>
    times === 0
      ? task
      : answered(asking(task).answeredByAgent(by(JUNO)), times - 1);
  const failed = (task: Task, code: RunFailureCode = 'exited') =>
    task.failed(
      TaskFailure.fromRun(code),
      said('The run failed.', Voice.station()),
      null,
      LINE,
    );
  const raised = (task: Task, cause: SpotlightQuestion = 'failing-checks') =>
    task.askedAbout(
      { ...said('Checks fail.', Voice.station()), raisedFor: cause },
      null,
    );
  const tagged = (task: Task, agent = JUNO) =>
    task.tagAgents([agent], byMaya, maya, MEMBERS);
  const askWords = (task: Task) => task.pendingAsk?.body.value;

  it('leaves a failure to people that came again after the work went on', () => {
    const once = failed(taskOf(JUNO));
    const again = failed(once.answeredByAgent(by(JUNO)));

    expect(once.firstResponder?.is(JUNO.id)).toBe(true);
    expect(again.firstResponder).toBeNull();
    expect(askWords(again)).toBe(
      'The run failed.\n\n**The station failed again.**',
    );
    expect(() => again.answeredByAgent(by(JUNO))).toThrow(
      /The station failed again/,
    );
    expect(() => again.takenOver(by(JUNO)).answeredByAgent(by(JUNO))).toThrow(
      /The station failed again/,
    );
    expect(
      failed(once.answeredByAgent(by(JUNO)), 'runner-lost').firstResponder,
    ).not.toBeNull();
  });

  it('knows a failure again behind another one', () => {
    const between = failed(
      failed(taskOf(JUNO)).answeredByAgent(by(JUNO)),
      'runner-lost',
    ).answeredByAgent(by(JUNO));

    expect(failed(between).firstResponder).toBeNull();
  });

  it('treats what Spotlight asks like a failure', () => {
    const again = raised(raised(taskOf(JUNO)).answeredByAgent(by(JUNO)));

    expect(raised(taskOf(JUNO)).firstResponder?.is(JUNO.id)).toBe(true);
    expect(again.firstResponder).toBeNull();
    expect(askWords(again)).toBe(
      'Checks fail.\n\n**The checks failed again.**',
    );
    expect(
      raised(raised(taskOf(JUNO)).answeredByAgent(by(JUNO)), 'no-pull-request')
        .firstResponder,
    ).not.toBeNull();
  });

  it('takes the question back when a failure comes again while the agent has it', () => {
    const waiting = asking(failed(taskOf(JUNO)).answeredByAgent(by(JUNO)));

    expect(waiting.firstResponder).not.toBeNull();
    expect(failed(waiting).firstResponder).toBeNull();
  });

  it('gives the next question after a correction to a person, until one has answered', () => {
    const corrected = answered(taskOf(JUNO)).corrected(byMaya, maya, MEMBERS);
    const next = asking(corrected);
    const after = next.answerAs(maya, NotePosition.of(0), byMaya);

    expect(next.firstResponder).toBeNull();
    expect(askWords(next)).toBe(
      'Which table?\n\n**A person corrected an agent’s last answer, so a person answers this one.**',
    );
    expect(() => next.answeredByAgent(by(JUNO))).toThrow(/corrected/);
    expect(asking(after).firstResponder?.is(JUNO.id)).toBe(true);
  });

  it('takes the open question from the agent when a person who cannot answer it corrects the agent', () => {
    const asked = asking(
      answered(taskOf(JUNO)).assign(
        PEOPLE.leon,
        TeamMembers.of([PEOPLE.leon, PEOPLE.maya]),
      ),
    );
    asked.pullEvents();

    const corrected = asked.corrected(byMaya, maya, MEMBERS);

    expect(
      corrected
        .pullEvents()
        .flatMap((event) =>
          event instanceof TaskAskLeftToPeople ? [event.because] : [],
        ),
    ).toEqual(['needs-a-person']);
    expect(asked.firstResponder).not.toBeNull();
    expect(corrected.waitsOnAQuestion).toBe(true);
    expect(corrected.firstResponder).toBeNull();
  });

  it('gives a person the question after three answers by agents', () => {
    const two = answered(taskOf(JUNO), 2);
    const three = answered(taskOf(JUNO), 3);

    expect(asking(two).firstResponder).not.toBeNull();
    expect(asking(three).firstResponder).toBeNull();
    expect(askWords(asking(three))).toBe(
      'Which table?\n\n**Agents gave the last 3 answers here, so a person answers this one.**',
    );
    expect(() => asking(three).answeredByAgent(by(JUNO))).toThrow(
      /last 3 answers/,
    );
    expect(askWords(asking(two))).toBe('Which table?');
  });

  it('counts anew once a person moved the task by hand or wrote to it, not once they tagged an agent', () => {
    const three = answered(taskOf(JUNO), 3);
    const moved = three.moveTo(
      LINE,
      LINE.backlog.id,
      TaskRank.of('m'),
      byMaya,
      { mover: PEOPLE.maya },
    );

    expect(asking(moved).firstResponder).not.toBeNull();
    expect(asking(tagged(three)).firstResponder).toBeNull();
  });

  it('counts anew after words of a person from another tool, not after what only bears their name', () => {
    const outside = (author: UserId | null, anchor: Anchor | null) => {
      const task = asking(answered(taskOf(JUNO), 2));
      const heard = task.reactTo(
        {
          kind: 'answers',
          to: openFrom(task),
          aside: null,
          line: LINE,
          body: TaskNoteBody.of('The main one.'),
          anchor,
        },
        {
          at: START,
          voice: Voice.world(author),
          fromOutside: false,
          members: MEMBERS,
          attachments: [],
          ranksAtDestination: [],
        },
      );

      return asking(answered(heard ?? task));
    };
    const comment = Anchor.of({ body: 'The main one.' });

    expect(outside(PEOPLE.maya, comment).firstResponder).not.toBeNull();
    expect(outside(PEOPLE.maya, null).firstResponder).toBeNull();
    expect(outside(null, comment).firstResponder).toBeNull();
  });

  it('does not take the approval of a call for an answer', () => {
    const approved = (task: Task) => {
      const run = RunId.of('run_1');
      const waiting = askingApproval(
        task.assignRun(run, LINE),
        run,
        PEOPLE.maya,
        START,
      );

      return waiting.answerAs(maya, openFrom(waiting), byMaya, 'approved');
    };
    const asks = (task: Task) =>
      task.putToAPerson(
        task.currentRunId ?? RunId.of('run_none'),
        said('Which table?', Voice.station()),
      );

    expect(asks(approved(answered(taskOf(JUNO), 3))).firstResponder).toBeNull();
    expect(
      asks(
        approved(answered(taskOf(JUNO)).corrected(byMaya, maya, MEMBERS)),
      ).answerDenied(JUNO.id, START),
    ).toBe('corrected');
    expect(asks(approved(taskOf(JUNO))).firstResponder).not.toBeNull();
  });

  it('lets the agent answer that a person tagged after the question, whatever else holds', () => {
    const withheld = [
      asking(answered(taskOf(JUNO), 3)),
      asking(answered(taskOf(JUNO)).corrected(byMaya, maya, MEMBERS)),
      failed(failed(taskOf(JUNO)).answeredByAgent(by(JUNO))),
      asking(taskOf(JUNO)).leftToPeople(null, minute(15), 'said-nothing'),
    ];

    for (const task of withheld) {
      expect(
        tagged(task).answeredByAgent(by(JUNO, minute(60))).waitsOnAQuestion,
      ).toBe(false);
      expect(() =>
        tagged(task, MILO).answeredByAgent(by(JUNO, minute(60))),
      ).toThrow(InvalidTaskTransitionError);
    }
  });

  it('takes an answer for 15 minutes, by the time it comes', () => {
    const task = asking(taskOf(JUNO));
    const last = new Date(+minute(15) - 1);

    expect(task.answerDenied(JUNO.id, last)).toBeNull();
    expect(task.answerDenied(JUNO.id, minute(15))).toBe('with-people');
    expect(() => task.answeredByAgent(by(JUNO, minute(15)))).toThrow(
      /15 minutes/,
    );
    expect(
      task
        .leftToPeople(null, minute(1), 'said-nothing')
        .answerDenied(JUNO.id, minute(2)),
    ).toBe('with-people');
  });

  it('gives an agent no new 15 minutes for taking the task over', () => {
    const task = asking(tagged(taskOf(JUNO), MILO));
    const taken = task.takenOver(by(MILO, minute(10)));

    expect(taken.follower).toEqual(MILO);
    expect(taken.firstResponder).toEqual(FirstResponder.of(MILO, minute(15)));
    expect(task.takenOver(by(MILO, minute(15))).firstResponder).toBeNull();
    expect(
      task
        .leftToPeople(null, minute(15), 'said-nothing')
        .takenOver(by(JUNO, minute(16))).firstResponder,
    ).toBeNull();
    expect(
      tagged(asking(taskOf(null)), MILO)
        .takenOver(by(MILO, minute(20)))
        .takenOver(by(MILO, minute(30))).firstResponder?.until,
    ).toEqual(minute(35));
  });

  it.each<[SpotlightQuestion, string]>([
    ['no-hand-over', 'The run ended without a hand-over again.'],
    ['not-followed', 'The hand-over failed again.'],
    ['no-pull-request', 'The task still has no pull request.'],
    [
      'closed-pull-request',
      'A pull request of the task is still closed without merging.',
    ],
    ['failing-checks', 'The checks failed again.'],
    ['unread-checks', 'Spotlight could not read the checks this time either.'],
  ])('says for %s that it came again', (cause, sentence) => {
    const again = raised(
      raised(taskOf(JUNO), cause).answeredByAgent(by(JUNO)),
      cause,
    );

    expect(askWords(again)).toBe(`Checks fail.\n\n**${sentence}**`);
    expect(() => again.answeredByAgent(by(JUNO))).toThrow(sentence);
  });

  it('names a hook whose failure comes again', () => {
    const reported = (task: Task) =>
      task.failed(
        TaskFailure.fromHook('lint', 'exit-1'),
        said('From the hook lint:\n\nIt failed.', Voice.station()),
        null,
        LINE,
      );
    const again = reported(reported(taskOf(JUNO)).answeredByAgent(by(JUNO)));

    expect(askWords(again)).toBe(
      'From the hook lint:\n\nIt failed.\n\n**The hook lint reported a failure again.**',
    );
  });

  it('lets an agent that could answer before it took over still do so, and gives it no new time', () => {
    const minutes = [1, 15, 40];

    for (const follower of [null, JUNO]) {
      const task = asking(tagged(taskOf(follower), MILO));

      for (const n of minutes) {
        const taken = task.takenOver(by(MILO, minute(n)));

        expect(taken.firstResponder?.until ?? null).toEqual(
          follower && n < 15 ? minute(15) : null,
        );
        expect(taken.answerDenied(MILO.id, minute(60))).toBeNull();
        expect(
          taken.answeredByAgent(by(MILO, minute(60))).waitsOnAQuestion,
        ).toBe(false);
      }
    }
  });

  it('keeps the question from the agent that had it first and was too late, also once it takes the task over', () => {
    const task = asking(tagged(taskOf(JUNO)));
    const late = tagged(task, MILO)
      .takenOver(by(MILO, minute(1)))
      .leftToPeople(null, minute(16), 'said-nothing');

    expect(
      task.takenOver(by(JUNO, minute(16))).answerDenied(JUNO.id, minute(16)),
    ).toBe('with-people');
    expect(late.answerDenied(JUNO.id, minute(16))).toBe('with-people');
    expect(late.answerDenied(MILO.id, minute(16))).toBeNull();
  });

  it.each([
    [
      'was too late',
      (task: Task) => task.leftToPeople(null, minute(15), 'said-nothing'),
    ],
    ['passed it on', (task: Task) => task.passedToPeople(by(JUNO, minute(5)))],
  ])(
    'keeps the question from the first agent that %s, though another one has new time for it',
    (_how, ends) => {
      const asked = asking(tagged(tagged(taskOf(JUNO)), MILO));
      const milos = tagged(ends(asked), MILO).takenOver(by(MILO, minute(21)));
      const back = milos.takenOver(by(JUNO, minute(22)));

      expect(milos.firstResponder?.until).toEqual(minute(36));
      expect(milos.answerDenied(JUNO.id, minute(22))).toBe('with-people');
      expect(milos.answerDenied(MILO.id, minute(22))).toBeNull();
      expect(back.follower).toEqual(JUNO);
      expect(back.firstResponder).toBeNull();
      expect(back.answerDenied(JUNO.id, minute(22))).toBe('with-people');
      expect(
        instanceOf(
          TaskAskLeftToPeople,
          back
            .pullEvents()
            .filter((event) => event instanceof TaskAskLeftToPeople)
            .pop(),
        ).agent,
      ).toEqual(MILO.id);
      expect(tagged(back).answerDenied(JUNO.id, minute(22))).toBeNull();
    },
  );

  it('leaves the first agent its own 15 minutes when it takes the task back in time', () => {
    const milos = tagged(asking(tagged(taskOf(JUNO))), MILO).takenOver(
      by(MILO, minute(2)),
    );

    expect(milos.firstResponder?.until).toEqual(minute(17));
    expect(milos.answerDenied(JUNO.id, minute(3))).toBeNull();
    expect(milos.takenOver(by(JUNO, minute(3))).firstResponder?.until).toEqual(
      minute(15),
    );
  });

  it('keeps to the 15 minutes for a question from before Spotlight noted who had it first', () => {
    const asked = asking(taskOf(JUNO));
    const older = Task.rehydrate({
      ...asked,
      notes: asked.notes.map((note) =>
        TaskNote.of({ ...note, askedFirst: null }),
      ),
    });

    expect(older.answerDenied(JUNO.id, minute(14))).toBeNull();
    expect(older.answerDenied(JUNO.id, minute(15))).toBe('with-people');
  });

  it('tells that people have the question when an agent takes over too late, before the timer', () => {
    const task = asking(tagged(taskOf(JUNO), MILO));

    task.pullEvents();

    const left = (at: Date) =>
      task
        .takenOver(by(MILO, at))
        .pullEvents()
        .filter((event) => event instanceof TaskAskLeftToPeople);

    expect(left(minute(15))).toMatchObject([{ agent: JUNO.id }]);
    expect(left(new Date(+minute(15) - 1))).toEqual([]);
  });

  it('lets a wake-up that ends leave only the question of its own agent', () => {
    const task = asking(tagged(taskOf(JUNO), MILO));
    const milos = task.takenOver(by(MILO, minute(1)));
    const first = NotePosition.of(1);

    expect(milos.leftBy(JUNO.id, first, minute(2), 'run-failed')).toBe(milos);
    expect(
      milos.leftBy(MILO.id, first, minute(2), 'run-failed').firstResponder,
    ).toBeNull();
    expect(
      task.leftBy(JUNO.id, NotePosition.of(7), minute(2), 'run-failed'),
    ).toBe(task);
    expect(
      task.leftBy(JUNO.id, first, minute(2), 'run-failed').firstResponder,
    ).toBeNull();
  });

  it('says why people answer only under a question that an agent could answer otherwise', () => {
    // Neither an approval nor words of a person end what a correction does.
    const corrected = answered(taskOf(JUNO)).corrected(byMaya, maya, MEMBERS);
    const run = RunId.of('run_1');
    const approval = askingApproval(
      corrected.assignRun(run, LINE),
      run,
      PEOPLE.maya,
      START,
    );
    const works = corrected.assignRun(run, LINE);
    const held = asking(
      works.heldOnMessage(
        null,
        {
          id: HoldId.of('hold_1'),
          members: MEMBERS,
          line: LINE,
          currentRunStarted: true,
          at: START,
        },
        byMaya,
        works.stationId,
        maya,
      ),
    );

    expect(approval.pendingAsk?.approval).not.toBeNull();
    expect(approval.pendingAsk?.notice).toBeNull();
    expect(held.onHold).toBe(true);
    expect(askWords(held)).toBe('Which table?');
    expect(askWords(asking(corrected))).toMatch(/A person corrected/);
  });

  it('keeps a correction open though a tagged agent answers since, and names it before three answers', () => {
    const corrected = answered(taskOf(JUNO)).corrected(byMaya, maya, MEMBERS);
    const again = (task: Task) =>
      tagged(asking(task)).answeredByAgent(by(JUNO));

    expect(asking(again(corrected)).answerDenied(JUNO.id, START)).toBe(
      'corrected',
    );
    expect(
      asking(again(again(again(corrected)))).answerDenied(JUNO.id, START),
    ).toBe('corrected');
  });

  it('says nothing about agents where none follows the task', () => {
    const milos = (task: Task) =>
      asking(tagged(task, MILO)).answeredByAgent(by(MILO));
    const four = asking(milos(milos(milos(taskOf(null)))));

    expect(askWords(four)).toBe('Which table?');
    expect(() => four.answeredByAgent(by(MILO))).toThrow(/last 3 answers/);
  });
});

describe('Task on which a person tags an agent', () => {
  const MEMBERS = TeamMembers.of([PEOPLE.maya]);
  const tagging = (task: Task, ...agents: readonly SpeakingAgent[]) =>
    task.tagAgents(
      agents,
      said('@Milo what would you do?', Voice.person(PEOPLE.maya)),
      actingAs(PEOPLE.maya),
      MEMBERS,
    );

  it('keeps waiting, keeps the line out of it, and becomes that person’s', () => {
    const tagged = tagging(asking(taskOf(null)), MILO);

    expect(tagged.waitsOnAQuestion).toBe(true);
    expect(tagged.running).toBe(false);
    expect(tagged.assignee).toEqual(PEOPLE.maya);
    expect(tagged.unacknowledged).toEqual([]);
    expect(
      tagged.pullEvents().filter((event) => event instanceof TaskAgentsTagged),
    ).toMatchObject([{ agents: [MILO], note: { value: 1 } }]);
  });

  // Its run goes before those of all stations.
  it.each([
    ['an agent', Voice.agent(JUNO)],
    ['a station or a hook', Voice.station()],
    ['somebody outside', Voice.world()],
    ['a member, as an integration heard it', Voice.world(PEOPLE.maya)],
    ['somebody else', Voice.person(PEOPLE.leon)],
  ])('is tagged on by nobody in the voice of %s', (_, voice) => {
    expect(() =>
      asking(taskOf(null)).tagAgents(
        [MILO],
        said('@Milo what would you do?', voice),
        actingAs(PEOPLE.maya),
        MEMBERS,
      ),
    ).toThrow(/not in the voice of the person who sent it/);
  });

  it('becomes the person’s who tags or corrects an agent while its assignee cannot act on the team', () => {
    const maya = {
      ...actingAs(PEOPLE.maya),
      actors: TeamActors.of([PEOPLE.maya]),
    };
    const leons = (task: Task) =>
      task.assign(PEOPLE.leon, TeamMembers.of([PEOPLE.leon]));
    const words = said('No, the accounts table.', Voice.person(PEOPLE.maya));
    const answered = leons(asking(taskOf(JUNO))).answeredByAgent(
      said('The users table.', Voice.agent(JUNO)),
    );

    expect(
      leons(asking(taskOf(null))).tagAgents([MILO], words, maya, MEMBERS)
        .assignee,
    ).toEqual(PEOPLE.maya);
    expect(answered.corrected(words, maya, MEMBERS).assignee).toEqual(
      PEOPLE.maya,
    );
    expect(
      answered.corrected(words, actingAs(PEOPLE.maya), MEMBERS).assignee,
    ).toEqual(PEOPLE.leon);
  });

  it('tells the line nothing of a tag or of advice', () => {
    const advised = tagging(asking(taskOf(null)), MILO).passedToPeople(
      said('I would take the users table.', Voice.agent(MILO)),
    );

    expect(advised.waitsOnAQuestion).toBe(true);
    expect(advised.unacknowledged).toEqual([]);
    expect(advised.briefedOn(LINE).notes.map((note) => note.body)).toEqual([
      'Which table?',
    ]);
  });

  it('takes the answer of a tagged agent, and not of another one', () => {
    const tagged = tagging(asking(taskOf(null)), MILO);

    expect(
      tagged.answeredByAgent(said('The users table.', Voice.agent(MILO)))
        .waitsOnAQuestion,
    ).toBe(false);
    expect(() =>
      tagged.answeredByAgent(said('The users table.', Voice.agent(JUNO))),
    ).toThrow(InvalidTaskTransitionError);
  });

  it('lets a tagged agent take it over', () => {
    const taken = tagging(asking(taskOf(null)), MILO).takenOver(
      said('I take it from here.', Voice.agent(MILO)),
    );

    expect(taken.follower).toEqual(MILO);
    expect(taken.firstResponder?.is(MILO.id)).toBe(true);
  });

  it('says once that a tagged agent gave no answer', () => {
    const tagged = tagging(asking(taskOf(null)), MILO);
    const unanswered = tagged.tagUnanswered(MILO, NotePosition.of(1), START);

    expect(lastOf(unanswered.notes)?.voice.agent).toEqual(MILO);
    expect(unanswered.tagUnanswered(MILO, NotePosition.of(1), START)).toBe(
      unanswered,
    );
  });

  it('does not take a change that somebody asked the agent for as its reply to a tag', () => {
    const changed = tagging(asking(taskOf(null)), MILO).changesOnRequest(
      'move',
      { asker: 'Ada', agent: MILO },
      { line: LINE, to: LINE.backlog, at: START, isStopping: false },
    );

    expect(lastOf(changed.notes)?.body.value).toBe(
      `Ada asked Milo to move this task to ${LINE.backlog.name.value}.`,
    );
    expect(
      lastOf(changed.tagUnanswered(MILO, NotePosition.of(1), START).notes)
        ?.voice.agent,
    ).toEqual(MILO);
  });

  it('still owes an answer to a tag when the agent only said what it thinks of a request', () => {
    const run = RunId.of('run_1');
    const requested = askingApproval(
      taskOf(null).followedForLine(JUNO).assignRun(run, LINE),
      run,
      null,
      START,
    );
    const request = present(requested.pendingAsk).position;
    const viewed = tagging(requested, JUNO).viewedByAgent(
      said('Approve it.', Voice.agent(JUNO)),
      request,
    );

    expect(lastOf(viewed.notes)?.viewOn).toEqual(request);
    expect(viewed.pullEvents().map(({ kind }) => kind)).not.toContain(
      'task.agent-spoke',
    );
    expect(
      viewed.tagUnanswered(JUNO, NotePosition.of(1), START).notes,
    ).toHaveLength(viewed.notes.length + 1);
  });

  it('sends a correction of an agent’s answer to the line, without a hold', () => {
    const corrected = asking(taskOf(JUNO))
      .answeredByAgent(said('The users table.', Voice.agent(JUNO)))
      .corrected(
        said('No, the accounts table.', Voice.person(PEOPLE.maya)),
        actingAs(PEOPLE.maya),
        MEMBERS,
      );

    expect(corrected.onHold).toBe(false);
    expect(corrected.assignee).toEqual(PEOPLE.maya);
    expect(corrected.agentAnswer?.body.value).toBe('The users table.');
    expect(lastOf(corrected.unacknowledged)?.body.value).toBe(
      'No, the accounts table.',
    );
    expect(
      corrected.pullEvents().find((event) => event instanceof TaskToldAgent),
    ).toMatchObject({ agent: JUNO.id, what: 'corrected' });
  });

  describe('what the line hears', () => {
    const answered = asking(taskOf(JUNO)).answeredByAgent(
      said('The users table.', Voice.agent(JUNO)),
    );
    const byMaya = (task: Task, words: string) =>
      task.corrected(
        said(words, Voice.person(PEOPLE.maya)),
        actingAs(PEOPLE.maya),
        MEMBERS,
      );
    const heard = (task: Task) =>
      task.notes.slice(1).map((note) => task.tells(note, LINE).value);

    it('says that an agent answered, and that a person counts more', () => {
      expect(heard(answered)).toEqual([
        'Juno, an agent of the team, answered this. If a person says something else, follow the person.\n\nThe users table.',
      ]);
    });

    const over =
      'A person corrected the answer of Juno. Where the two differ, follow the person.';

    it('says that a correction goes over the answer, also a second one', () => {
      expect(
        heard(
          byMaya(byMaya(answered, 'No, accounts.'), 'With the old rows.'),
        ).slice(1),
      ).toEqual([`${over}\n\nNo, accounts.`, `${over}\n\nWith the old rows.`]);
    });

    it('answers what the line asks now with a correction, so that it goes on', () => {
      const asked = answered.askedAbout(
        said('Which rows?', Voice.station()),
        null,
      );

      expect(asked.waitsOnAQuestion).toBe(true);

      const corrected = byMaya(asked, 'No, accounts. All rows.');

      expect(corrected.waitsOnAQuestion).toBe(false);
      expect(corrected.assignee).toEqual(PEOPLE.maya);
      expect(lastOf(corrected.notes)).toMatchObject({
        kind: 'answered',
        form: 'correction',
      });
    });

    it('leaves the question to its assignee when somebody else corrects', () => {
      const asked = answered
        .assign(PEOPLE.leon, TeamMembers.of([PEOPLE.leon, PEOPLE.maya]))
        .askedAbout(said('Which rows?', Voice.station()), null);
      const corrected = byMaya(asked, 'No, accounts.');

      expect(corrected.waitsOnAQuestion).toBe(true);
      expect(corrected.assignee).toEqual(PEOPLE.leon);
      expect(lastOf(corrected.unacknowledged)?.body.value).toBe(
        'No, accounts.',
      );
    });

    it('leaves a connection that the line asks for to whom it asks', () => {
      const run = RunId.of('run_2');
      const { task: asking } = answered.assignRun(run, LINE).askToConnect(
        run,
        said('Connect Linear.', Voice.station(run)),
        ConnectionAsk.of({
          teamId: LINE.teamId,
          integration: IntegrationName.of('linear'),
          providedBy: 'Linear',
          personId: PEOPLE.maya,
        }),
      );
      const corrected = byMaya(asking, 'No, accounts.');

      expect(corrected.awaitingReview).toBe(true);
      expect(lastOf(corrected.notes)?.kind).toBe('message');
    });

    it('tells the agent that follows the task, and the one it corrects', () => {
      const asked = tagging(asking(taskOf(JUNO)), MILO)
        .answeredByAgent(said('The users table.', Voice.agent(MILO)))
        .askedAbout(said('Which rows?', Voice.station()), null);

      asked.pullEvents();

      expect(
        byMaya(asked, 'No, accounts. All rows.')
          .pullEvents()
          .flatMap((event) =>
            event instanceof TaskToldAgent
              ? [[event.agent.value, event.what]]
              : [],
          ),
      ).toEqual([
        [MILO.id.value, 'corrected'],
        [JUNO.id.value, 'answered'],
      ]);
    });

    it('says so also when the line spoke in between', () => {
      const asked = answered.askedAbout(
        said('Which rows?', Voice.station()),
        null,
      );

      expect(lastOf(heard(byMaya(asked, 'No, accounts.')))).toBe(
        `${over}\n\nNo, accounts.`,
      );
    });

    it('keeps a correction among what a person told the run', () => {
      expect(lastOf(byMaya(answered, 'No, accounts.').notes)).toMatchObject({
        form: 'correction',
        tellsInWords: true,
      });
    });

    it('leaves alone other words, and what Spotlight writes for a person', () => {
      const held = answered.heldOnMessage(
        null,
        {
          id: HoldId.of('hold_1'),
          members: MEMBERS,
          line: LINE,
          currentRunStarted: true,
          at: START,
        },
        said('Take your time.', Voice.person(PEOPLE.maya)),
        answered.stationId,
        actingAs(PEOPLE.maya),
      );

      expect(held.notes.length).toBeGreaterThan(answered.notes.length);
      expect(
        heard(held).filter((words) => words.includes('corrected the answer')),
      ).toEqual([]);
    });
  });

  it('has nothing to correct before an agent answered', () => {
    expect(() =>
      asking(taskOf(JUNO)).corrected(
        said('No.', Voice.person(PEOPLE.maya)),
        actingAs(PEOPLE.maya),
        MEMBERS,
      ),
    ).toThrow(InvalidTaskTransitionError);
  });
});

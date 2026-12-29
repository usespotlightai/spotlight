// Who may answer the question of a task after a person stopped its run.
//
//   juno's task; maya stops the run; juno answers                      // → refused: it waits for people
//   juno's task; maya stops the run; juno takes over; juno answers     // → refused as well
//   juno's task; maya stops the run; maya tags milo; milo answers      // → the run goes on
//   juno's task; maya tags milo; maya stops the run; milo answers      // → refused: the tag came before
//   juno's task; the run asks; maya stops the run; juno answers        // → refused, though juno could answer until then
//   juno's task; maya stops the run; maya answers; the run asks        // → juno is asked first again
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import { pullRequestChecks } from '@work/application/ports/pull-request-checks.fake-spec';
import { RunRouting } from '@work/application/services/run-routing.service';
import {
  actingAs,
  LINE,
  loadable,
  openFrom,
  PEOPLE,
  RANK,
  START,
  stationAt,
  TEAM,
} from '@work/domain/aggregates/delivery-tasks.fake-spec';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { TaskAskLeftToPeople } from '@work/domain/events/task-ask-left-to-people.event';
import { TaskAskedAgent } from '@work/domain/events/task-asked-agent.event';
import { TaskAsked } from '@work/domain/events/task-asked.event';
import { TaskQuestionTaken } from '@work/domain/events/task-question-taken.event';
import { TaskToldAgent } from '@work/domain/events/task-told-agent.event';
import { InvalidTaskTransitionError } from '@work/domain/exceptions/invalid-task-transition.error';
import { HandoverFor } from '@work/domain/services/handover-for';
import { AgentStart } from '@work/domain/value-objects/agent-start.vo';
import { Handover } from '@work/domain/value-objects/handover.vo';
import type { LeftBecause } from '@work/domain/value-objects/left-because';
import { RunResult } from '@work/domain/value-objects/run-result.vo';
import { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';

import type { Told } from '../support/question-lives';
import { noting, saying, seen } from './histories';

type Agent = 'juno' | 'milo';

const SPEAKING: Readonly<Record<Agent, SpeakingAgent>> = {
  juno: SpeakingAgent.of({ id: 'juno', name: 'Juno' }),
  milo: SpeakingAgent.of({ id: 'milo', name: 'Milo' }),
};

// What the run had done by the time it ended.
const STOPS = [
  'maya stops the run',
  'maya stops the run, which had handed over to the next station',
  'maya stops the run, which had said that the task is done',
  'maya stops the run, which had asked something',
  'maya stops the run, which had handed over nothing',
  'maya stops the run, which fails',
] as const;

const OTHERS = [
  'the run asks',
  'the run fails',
  'the run ends by itself',
  'maya answers',
  'maya tags juno',
  'maya tags milo',
  'juno answers',
  'milo answers',
  'juno passes it on',
  'milo passes it on',
  'juno takes over',
  'milo takes over',
] as const;

type Stop = (typeof STOPS)[number];

const STOPS_WHILE_WAITING: readonly Stop[] = [
  'maya stops the run',
  'maya stops the run, which fails',
];

type Step = Stop | (typeof OTHERS)[number];

const STEPS: readonly Step[] = [...STOPS, ...OTHERS];

const isStop = (step: Step): step is Stop =>
  STOPS.some((each) => each === step);

// ---- What the rule says ----

interface Said {
  readonly follower: Agent | null;
  readonly run: 'works' | 'waits' | 'none';
  readonly waits: boolean;
  // The question came with a stop, or its run was stopped while it waited, or the station failed again.
  readonly isPeoples: boolean;
  // It failed, which it had done before the work last went on. Then it is people's as well.
  readonly fails: boolean;
  readonly failedBefore: boolean;
  readonly tagged: readonly Agent[];
  // Since the question, or since the stop.
  readonly taggedSince: readonly Agent[];
  readonly first: Agent | null;
  // The agent that had this question first, and whether people had it since.
  readonly bound: Agent | null;
  readonly isBoundOver: boolean;
  readonly toldOfAStop: readonly Agent[];
  // How often an agent was asked to answer first, which costs a turn of it.
  readonly asked: number;
}

const begun = (follower: Agent | null): Said => ({
  follower,
  run: 'works',
  waits: false,
  isPeoples: false,
  fails: false,
  failedBefore: false,
  tagged: [],
  taggedSince: [],
  first: null,
  bound: null,
  isBoundOver: false,
  toldOfAStop: [],
  asked: 0,
});

const askedFirst = (said: Said, agent: Agent | null): Said =>
  agent
    ? {
        ...said,
        first: agent,
        bound: said.bound ?? agent,
        asked: said.asked + 1,
      }
    : said;

const goesOn = (said: Said): Said => ({
  ...said,
  run: 'works',
  waits: false,
  isPeoples: false,
  fails: false,
  failedBefore: said.failedBefore || said.fails,
  taggedSince: [],
  first: null,
  bound: null,
  isBoundOver: false,
});

const mayAnswer = (said: Said, agent: Agent): boolean =>
  said.waits &&
  (said.taggedSince.includes(agent) ||
    // The agent that had the question first cannot answer it any more once it is left to people.
    (!said.isPeoples && (said.bound !== agent || !said.isBoundOver)));

// The agent's step, or null where it is refused.
const byAgent = (
  said: Said,
  agent: Agent,
  does: 'answers' | 'passes it on' | 'takes over',
): Said | null => {
  if (said.follower !== agent && !said.tagged.includes(agent)) {
    return null;
  }

  switch (does) {
    case 'answers':
      return mayAnswer(said, agent) ? goesOn(said) : null;
    case 'passes it on':
      return { ...said, first: null };
    case 'takes over': {
      const taken = { ...said, follower: agent };

      // Only a tag since the question gives it a turn of its own. Otherwise it has the turn of the agent before it.
      if (said.waits && said.taggedSince.includes(agent)) {
        return said.first === agent ? taken : askedFirst(taken, agent);
      }

      return said.first === null || !(said.bound !== agent || !said.isBoundOver)
        ? { ...taken, first: null }
        : { ...taken, first: agent };
    }
  }
};

const withTag = (said: Said, agent: Agent): Said => ({
  ...said,
  tagged: [...new Set([...said.tagged, agent])].sort(),
  taggedSince: said.waits
    ? [...new Set([...said.taggedSince, agent])].sort()
    : [],
});

const stepped = (said: Said, step: Step): Said | 'refused' | null => {
  if (isStop(step)) {
    return said.run === 'works' ||
      (said.run === 'waits' && STOPS_WHILE_WAITING.includes(step))
      ? {
          ...said,
          run: 'none',
          waits: true,
          isPeoples: true,
          taggedSince: [],
          fails: said.fails || step === 'maya stops the run, which fails',
          first: null,
          toldOfAStop: said.follower
            ? [...said.toldOfAStop, said.follower]
            : said.toldOfAStop,
        }
      : null;
  }

  switch (step) {
    case 'the run asks':
    case 'the run fails': {
      const fails = step === 'the run fails';
      const again = fails && said.failedBefore;
      const waiting: Said = {
        ...said,
        run: fails ? 'none' : 'waits',
        waits: true,
        fails,
        isPeoples: again,
      };

      return said.run === 'works'
        ? askedFirst(waiting, again ? null : said.follower)
        : null;
    }
    // Nobody stopped it, so its question stays with whoever has it.
    case 'the run ends by itself':
      return said.run === 'waits' ? { ...said, run: 'none' } : null;
    case 'maya answers':
      return said.waits ? goesOn(said) : null;
    case 'maya tags juno':
      return withTag(said, 'juno');
    case 'maya tags milo':
      return withTag(said, 'milo');
    case 'juno answers':
      return byAgent(said, 'juno', 'answers') ?? 'refused';
    case 'milo answers':
      return byAgent(said, 'milo', 'answers') ?? 'refused';
    case 'juno passes it on':
      return byAgent(said, 'juno', 'passes it on') ?? 'refused';
    case 'milo passes it on':
      return byAgent(said, 'milo', 'passes it on') ?? 'refused';
    case 'juno takes over':
      return byAgent(said, 'juno', 'takes over') ?? 'refused';
    case 'milo takes over':
      return byAgent(said, 'milo', 'takes over') ?? 'refused';
  }
};

// Null where the step cannot come then, and `refused` where the task does not take it.
const after = (said: Said, step: Step): Said | 'refused' | null => {
  const next = stepped(said, step);

  return next !== null &&
    next !== 'refused' &&
    said.first !== null &&
    next.first === null &&
    next.waits
    ? { ...next, isBoundOver: true }
    : next;
};

// Why the agent that had the question does not have it any more.
const whyLeft = (step: Step): LeftBecause =>
  isStop(step)
    ? 'stopped'
    : step === 'juno passes it on' || step === 'milo passes it on'
      ? 'passed-on'
      : 'needs-a-person';

interface History {
  readonly follower: Agent | null;
  readonly steps: readonly Step[];
}

// Up to that many steps. One that changes nothing comes last, as what follows it follows without it too.
const walks = (said: Said, most: number): (readonly Step[])[] =>
  most === 0
    ? [[]]
    : [
        [],
        ...STEPS.flatMap((step) => {
          const next = after(said, step);

          if (next === null) {
            return [];
          }

          return next === 'refused' ||
            JSON.stringify(next) === JSON.stringify(said)
            ? [[step]]
            : walks(next, most - 1).map((rest) => [step, ...rest]);
        }),
      ];

const HISTORIES: readonly History[] = [null, 'juno' as const].flatMap(
  (follower) =>
    walks(begun(follower), 4)
      .concat(
        // Longer ones, about a task whose run was stopped at once, also while it failed.
        walks(begun(follower), 5).filter(
          ([first, ...rest]) =>
            (first === STOPS[0] || first === STOPS[5]) && rest.length === 4,
        ),
      )
      .map((steps) => ({ follower, steps })),
);

interface Seen {
  readonly taken: boolean;
  readonly works: boolean;
  readonly waits: boolean;
  readonly first: string | null;
  readonly toldOfAStop: readonly string[];
  readonly asked: number;
  // What the task tells of who has its question.
  readonly heard: readonly Told[];
  // Why the agent that had it does not have it any more.
  readonly why: LeftBecause | null;
}

const expectedOf = ({ follower, steps }: History): readonly Seen[] => {
  let said = begun(follower);

  return steps.map((step) => {
    const next = after(said, step);

    if (next === null) {
      throw new Error(`${step} cannot come then`);
    }

    const before = said;

    said = next === 'refused' ? said : next;

    const had = before.first !== null && said.first === null;
    const heard: readonly Told[] = [
      ...(!before.waits && said.waits
        ? [said.first ? ('asks its agent' as const) : ('asks people' as const)]
        : []),
      ...(had && said.waits ? ['left' as const] : []),
      // Only a person takes it. An agent that answers does not.
      ...(had && step === 'maya answers' ? ['taken' as const] : []),
    ];

    return {
      taken: next !== 'refused',
      works: said.run === 'works',
      waits: said.waits,
      first: said.first,
      toldOfAStop: said.toldOfAStop,
      asked: said.asked,
      heard,
      why: heard.includes('left') ? whyLeft(step) : null,
    };
  });
};

// ---- The task ----

const HERE = stationAt('implementation').id;

const said = (words: string, voice: Voice) => ({
  line: LINE,
  body: TaskNoteBody.of(words),
  at: START,
  voice,
});

const routing = new RunRouting(
  { placementsAt: async () => [] },
  { runIdFor: async () => RunId.of('run_next') },
  { now: () => START, sleep: async () => {} },
  pullRequestChecks(),
);

const PASSES_TO = LINE.optionsFrom(HERE).find(
  ({ word }) => word !== 'done' && word !== 'review',
)?.word;

if (PASSES_TO === undefined) {
  throw new Error('the station passes its work nowhere');
}

const NAMED: Partial<Record<Step, string>> = {
  'maya stops the run, which had handed over to the next station': PASSES_TO,
  'maya stops the run, which had said that the task is done': 'done',
  'maya stops the run, which had asked something': 'review',
};

const handedOver = (step: Step): Handover | null => {
  const next = NAMED[step];

  return next === undefined ? null : Handover.of({ next, note: 'Look at it.' });
};

const changed = async (before: Task, step: Step, n: number): Promise<Task> => {
  const task = before.wantsRun(LINE)
    ? before.assignRun(RunId.of(`run_${n}`), LINE)
    : before;
  const run = task.currentRunId ?? RunId.of('run_none');
  const maya = actingAs(PEOPLE.maya);
  const byMaya = said('Go on with it.', Voice.person(PEOPLE.maya));
  const by = (agent: Agent) => said('Users.', Voice.agent(SPEAKING[agent]));
  const tagging = (agent: Agent) =>
    task.tagAgents([SPEAKING[agent]], byMaya, maya, TEAM);

  if (
    isStop(step) ||
    step === 'the run fails' ||
    step === 'the run ends by itself'
  ) {
    const failure =
      step === 'the run fails' || step === 'maya stops the run, which fails'
        ? 'exited'
        : null;

    return routing.routed(
      HandoverFor.after({
        outcome: RunResult.of({
          exitCode: failure ? 1 : 0,
          failure,
          message: null,
          stopped: step === 'maya stops the run',
        }),
        handover: handedOver(step),
        line: LINE,
        currentStation: HERE,
        stopRequested: isStop(step),
      }),
      task,
      LINE,
      run,
    );
  }

  switch (step) {
    case 'the run asks':
      return task.putToAPerson(run, said('Which table?', Voice.station(run)));
    case 'maya answers':
      return task.answerAs(maya, openFrom(task), byMaya);
    case 'maya tags juno':
      return tagging('juno');
    case 'maya tags milo':
      return tagging('milo');
    case 'juno answers':
      return task.answeredByAgent(by('juno'));
    case 'milo answers':
      return task.answeredByAgent(by('milo'));
    case 'juno passes it on':
      return task.passedToPeople(by('juno'));
    case 'milo passes it on':
      return task.passedToPeople(by('milo'));
    case 'juno takes over':
      return task.takenOver(by('juno'));
    case 'milo takes over':
      return task.takenOver(by('milo'));
  }
};

const RULE = 'after a stop, only a person lets the task go on';
const STORED = 'what is stored of it can be loaded again';

oracleProperty({
  id: 'work-stopped-answers',
  law: {
    statement:
      'Once a person stops the run of a task, people get its question at once, and no agent can answer it, neither the one that follows the task nor one that was tagged before, whatever the run had done by then: worked, handed over, asked, failed or waited already. Taking the task over changes nothing of that, and gives no new turn on a question that waited before. A run that ends by itself while it waits leaves its question to whoever had it. One that fails where the station had failed before the work last went on leaves it to people too, as failed again, though nobody stopped it. What the task tells others says which it was: a person stopped it, an agent passed it on, or it needs a person. Only an agent that a person tags on the task after the last stop can answer, and that agent alone. Any agent that the task knows can still pass on what it found. The agent that follows the task is told of each stop once and is not asked to answer. As soon as somebody who may do so has answered, all is as before: the agent that follows the task gets its next question first.',
    authority:
      "The owner's decision that a person's Stop stays with people. task.first-responder.spec.ts: 'asks people at once, and tells its agent once without asking it', 'takes no answer of an agent, not even once it takes the task over', 'takes the answer of the very agent that a person tagged after the stop', 'takes the question that already waits away from its agent' and 'counts only a tag after the last stop'.",
    limits:
      'One task at one station with up to four steps, and five where its run is stopped first. That no agent answers a connection or a task on hold is in task.first-responder.spec.ts, and work-tool-approvals is about approvals, which only people give. After a person closes the question instead of answering it, a new one goes to the agent first again; that is in the spec too. An event that moves the task on by a rule of the line is left out. That the turn and the end of a run know of the stop is in work-taken-turns and hand-over.handler.spec.ts, and that the inbox shows the question is in agent-answers-first.e2e-spec.ts.',
  },
  owns: [
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.answerDenied',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.runStoppedByAPerson',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.answeredByAgent',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.takenOver',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.passedToPeople',
    'src/contexts/work/domain/entities/task-note.entity.ts#TaskNote.runStopped',
  ],
  histories: HISTORIES,
  label: ({ follower, steps }) =>
    [`${follower ?? 'nobody'}'s task`, ...steps].join('; '),
  model: expectedOf,
  driver: noting(async ({ follower, steps }, observe) => {
    let task = Task.add({
      line: LINE,
      at: HERE,
      title: TaskTitle.of('Fix the login'),
      rank: RANK,
      startedByAgent: follower && AgentStart.onItsOwn(SPEAKING[follower]),
      now: START,
      newId: () => 'task_1',
    });
    const shown: Seen[] = [];
    const toldOfAStop: string[] = [];
    let asked = 0;

    for (const [index, step] of steps.entries()) {
      let taken = true;
      const heard: Told[] = [];
      let why: LeftBecause | null = null;

      try {
        task = await changed(task, step, index);
      } catch (error) {
        if (!(error instanceof InvalidTaskTransitionError)) {
          throw error;
        }
        taken = false;
      }

      for (const event of taken ? task.pullEvents() : []) {
        if (event instanceof TaskToldAgent && event.what === 'stopped') {
          toldOfAStop.push(event.agent.value);
        }
        if (event instanceof TaskAskedAgent) {
          asked += 1;
        }
        if (event instanceof TaskAsked) {
          heard.push(event.agentFirst ? 'asks its agent' : 'asks people');
        }
        if (event instanceof TaskAskLeftToPeople) {
          heard.push('left');
          why = event.because;
        }
        if (event instanceof TaskQuestionTaken) {
          heard.push('taken');
        }
      }

      shown.push({
        taken,
        works: task.wantsRun(LINE) || (task.running && !task.awaitingReview),
        waits: task.waitsOnAQuestion,
        first: task.firstResponder?.agent.id.value ?? null,
        toldOfAStop: [...toldOfAStop],
        asked,
        heard,
        why,
      });
    }

    observe('steps', shown);
    observe('loads', loadable(task));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs('steps', RULE, seen(observations, 'steps'), expected) ??
    differs('loads', STORED, seen(observations, 'loads'), true) ??
    pass,
  calibrations: [
    {
      name: 'the agent that follows the task answers after a stop',
      law: RULE,
      history: {
        enumerated: HISTORIES.findIndex(
          ({ follower, steps }) =>
            follower === 'juno' &&
            steps.join() === 'maya stops the run,juno answers',
        ),
      },
      corrupt: saying('steps', [
        {
          taken: true,
          works: false,
          waits: true,
          first: null,
          toldOfAStop: ['juno'],
          asked: 0,
          heard: ['asks people'],
          why: null,
        },
        {
          taken: true,
          works: true,
          waits: false,
          first: null,
          toldOfAStop: ['juno'],
          asked: 0,
          heard: [],
          why: null,
        },
      ]),
    },
    {
      name: 'it cannot be loaded',
      law: STORED,
      history: { enumerated: 0 },
      corrupt: saying('loads', false),
    },
  ],
});

// Which agent may answer what a task asks, and when a person has to.
//
//   juno's task; it fails; juno answers; it fails in the same way            // → people's: the station failed again
//   juno's task; it fails; juno answers; it fails in another way             // → juno's first
//   juno's task; juno has answered; maya corrects; the run asks              // → people's, until maya has answered one
//   juno's task; agents have answered 3 times; the run asks                  // → people's
//   juno's task; the run asks; 15 minutes pass; juno answers                 // → too late, also where no timer has run
//   any of them; maya tags milo; milo answers                                // → the run goes on. juno still cannot answer
//   milo tagged; juno's task; the run asks; 14:59 pass; milo takes over      // → people get it one millisecond later
//   the same, and an hour passes; milo answers; juno answers                 // → milo's is taken, juno's is not
//   juno was too late; maya tags milo, who takes over; juno answers          // → juno's is not taken, though milo has time
//   the same; the wake-up of juno ends                                       // → milo still has the question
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
import { TaskAgentAnswerCorrected } from '@work/domain/events/task-agent-answer-corrected.event';
import { TaskAnsweredByAgent } from '@work/domain/events/task-answered-by-agent.event';
import { TaskAskLeftToPeople } from '@work/domain/events/task-ask-left-to-people.event';
import { TaskAskedAgent } from '@work/domain/events/task-asked-agent.event';
import { TaskAsked } from '@work/domain/events/task-asked.event';
import { TaskQuestionOverForAgent } from '@work/domain/events/task-question-over-for-agent.event';
import { TaskQuestionTaken } from '@work/domain/events/task-question-taken.event';
import { InvalidTaskTransitionError } from '@work/domain/exceptions/invalid-task-transition.error';
import { HandoverFor } from '@work/domain/services/handover-for';
import { AgentStart } from '@work/domain/value-objects/agent-start.vo';
import { Handover } from '@work/domain/value-objects/handover.vo';
import type { LeftBecause } from '@work/domain/value-objects/left-because';
import { RunResult } from '@work/domain/value-objects/run-result.vo';
import { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';
import { TaskFailure } from '@work/domain/value-objects/task-failure.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';

import { isKnownLife, type Told } from '../support/question-lives';
import { noting, saying, seen } from './histories';

type Agent = 'juno' | 'milo';

const AGENTS: readonly Agent[] = ['juno', 'milo'];

const SPEAKING: Readonly<Record<Agent, SpeakingAgent>> = {
  juno: SpeakingAgent.of({ id: 'juno', name: 'Juno' }),
  milo: SpeakingAgent.of({ id: 'milo', name: 'Milo' }),
};

const STEPS = [
  'the run asks',
  'it fails',
  'it fails in another way',
  'the run ends without a hand-over',
  'maya stops the run',
  'the run passes the task to the next station',
  'maya answers',
  'maya writes to the run',
  'maya corrects the last answer of an agent',
  'maya tags juno',
  'maya tags milo',
  'juno answers',
  'milo answers',
  'juno passes it on',
  'milo passes it on',
  'juno takes over',
  'milo takes over',
  'all but the last millisecond of the 15 minutes passes',
  'the 15 minutes pass',
  'the timer runs',
  'the wake-up of juno for the question ends',
] as const;

type Step = (typeof STEPS)[number];

// ---- What the rule says ----

const MINUTES_15 = 15 * 60_000;

type Trouble = 'failure' | 'other failure' | 'no hand-over';

// They end the work of a run with a question.
const ASKING: readonly Step[] = [
  'the run asks',
  'it fails',
  'it fails in another way',
  'the run ends without a hand-over',
  'maya stops the run',
];

const TROUBLE: Partial<Record<Step, Trouble>> = {
  'it fails': 'failure',
  'it fails in another way': 'other failure',
  'the run ends without a hand-over': 'no hand-over',
};

// Why people answer it.
type Reason =
  | 'stopped'
  | 'failed-again'
  | 'raised-again'
  | 'corrected'
  | 'three-in-a-row';

type Denied = 'asks-nothing' | 'with-people' | Reason;

interface Said {
  readonly follower: Agent | null;
  readonly now: number;
  readonly run: 'works' | 'waits' | 'none';
  readonly asks: boolean;
  readonly stopped: boolean;
  // What went wrong on this question, and what did before the work last went on.
  readonly troubles: readonly Trouble[];
  readonly before: readonly Trouble[];
  // The one of them that came again first.
  readonly again: Trouble | null;
  readonly corrected: boolean;
  readonly hasAgentAnswer: boolean;
  readonly inARow: number;
  readonly tagged: readonly Agent[];
  // Tagged since the question, or since the stop.
  readonly wanted: readonly Agent[];
  readonly first: Agent | null;
  readonly until: number;
  // The agent that had this question first. Its 15 minutes hold for it, whoever follows the task by now, and are over
  // for good once people have the question.
  readonly bound: Agent | null;
  readonly boundUntil: number;
  // How often people were told that they have a question now that an agent had.
  readonly left: number;
  readonly moved: boolean;
  // How often an agent was asked to answer first, which costs a turn of it.
  readonly asked: number;
  // What people read under the question.
  readonly told: Reason | null;
}

const begun = (follower: Agent | null): Said => ({
  follower,
  now: 0,
  run: 'works',
  asks: false,
  stopped: false,
  troubles: [],
  before: [],
  again: null,
  corrected: false,
  hasAgentAnswer: false,
  inARow: 0,
  tagged: [],
  wanted: [],
  first: null,
  until: 0,
  bound: null,
  boundUntil: 0,
  left: 0,
  moved: false,
  asked: 0,
  told: null,
});

const reasonOf = (said: Said): Reason | null => {
  if (said.stopped) {
    return 'stopped';
  }
  if (said.again) {
    return said.again === 'no hand-over' ? 'raised-again' : 'failed-again';
  }
  if (said.corrected) {
    return 'corrected';
  }

  return said.inARow >= 3 ? 'three-in-a-row' : null;
};

const deniedTo = (said: Said, agent: Agent): Denied | null => {
  if (!said.asks) {
    return 'asks-nothing';
  }
  if (said.wanted.includes(agent)) {
    return null;
  }

  const reason = reasonOf(said);

  if (reason) {
    return reason;
  }

  return said.bound === agent && said.now >= said.boundUntil
    ? 'with-people'
    : null;
};

const askedFirst = (said: Said, agent: Agent): Said => ({
  ...said,
  first: agent,
  bound: said.bound ?? agent,
  boundUntil: said.bound ? said.boundUntil : said.now + MINUTES_15,
  until: said.now + MINUTES_15,
  asked: said.asked + 1,
});

const withTrouble = (said: Said, trouble: Trouble | undefined): Said =>
  trouble
    ? {
        ...said,
        troubles: [...new Set([...said.troubles, trouble])].sort(),
        again: said.again ?? (said.before.includes(trouble) ? trouble : null),
      }
    : said;

const goesOn = (said: Said): Said => ({
  ...said,
  run: 'works',
  asks: false,
  stopped: false,
  before: [...new Set([...said.before, ...said.troubles])].sort(),
  troubles: [],
  again: null,
  wanted: [],
  first: null,
  until: 0,
  bound: null,
  boundUntil: 0,
  told: null,
});

const asks = (
  said: Said,
  how: { stopped?: boolean; waits?: boolean; trouble?: Trouble | undefined },
): Said => {
  const asking = withTrouble(
    {
      ...said,
      // No two questions come at the same moment.
      now: said.now + 1,
      run: how.waits === true ? 'waits' : 'none',
      asks: true,
      stopped: how.stopped === true,
      wanted: [],
    },
    how.trouble,
  );
  const reason = reasonOf(asking);

  if (!said.follower) {
    return asking;
  }

  // A question after a stop says so in its own words.
  return reason
    ? { ...asking, told: reason === 'stopped' ? null : reason }
    : askedFirst(asking, said.follower);
};

const looked = (said: Said): Said => ({ ...said, inARow: 0 });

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
      return deniedTo(said, agent) === null
        ? {
            ...goesOn(said),
            hasAgentAnswer: true,
            inARow: said.inARow + 1,
          }
        : null;
    case 'passes it on':
      return { ...said, first: null, until: 0 };
    case 'takes over': {
      const taken = { ...said, follower: agent };

      if (said.asks && said.wanted.includes(agent)) {
        return said.first === agent ? taken : askedFirst(taken, agent);
      }

      // It has what is left of the 15 minutes of the one before it, and no turn of its own for that.
      // The one that had the question first has no more than its own.
      const until =
        said.bound === agent
          ? Math.min(said.until, said.boundUntil)
          : said.until;

      return said.first !== null && said.now < until
        ? { ...taken, first: agent, until }
        : { ...taken, first: null, until: 0 };
    }
  }
};

const withTag = (said: Said, agent: Agent): Said => ({
  ...said,
  tagged: [...new Set([...said.tagged, agent])].sort(),
  wanted: said.asks ? [...new Set([...said.wanted, agent])].sort() : [],
});

const stepped = (said: Said, step: Step): Said | 'refused' | null => {
  const works = said.run === 'works';

  switch (step) {
    case 'the run asks':
      return works ? asks(said, { waits: true }) : null;
    case 'it fails':
    case 'it fails in another way': {
      if (works) {
        return asks(said, { trouble: TROUBLE[step] });
      }

      // A hook fails while the task waits.
      const failed = withTrouble(said, TROUBLE[step]);

      // One that came again takes the question from the agent, unless a person tagged that agent there.
      return failed.first !== null &&
        reasonOf(failed) !== null &&
        !failed.wanted.includes(failed.first)
        ? { ...failed, first: null, until: 0 }
        : failed;
    }
    case 'the run ends without a hand-over':
      return works ? asks(said, { trouble: TROUBLE[step] }) : null;
    case 'maya stops the run':
      return works ? asks(said, { stopped: true }) : null;
    case 'the run passes the task to the next station':
      return works && !said.moved ? { ...said, before: [], moved: true } : null;
    case 'maya answers':
      return said.asks ? { ...looked(goesOn(said)), corrected: false } : null;
    case 'maya writes to the run':
      return works ? looked(said) : null;
    case 'maya corrects the last answer of an agent':
      return said.hasAgentAnswer
        ? { ...looked(said.asks ? goesOn(said) : said), corrected: true }
        : null;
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
    case 'all but the last millisecond of the 15 minutes passes':
      return said.first && said.now < said.until - 1
        ? { ...said, now: said.until - 1 }
        : null;
    case 'the 15 minutes pass':
      return said.first && said.now < said.until
        ? { ...said, now: said.until }
        : null;
    case 'the timer runs':
      return said.first && said.now >= said.until
        ? { ...said, first: null, until: 0 }
        : null;
    // It leaves only what its own agent has.
    case 'the wake-up of juno for the question ends':
      return said.asks && said.bound === 'juno'
        ? said.first === 'juno'
          ? { ...said, first: null, until: 0 }
          : said
        : null;
  }
};

// Null where the step cannot come then, and `refused` where the task does not take it.
const after = (said: Said, step: Step): Said | 'refused' | null => {
  const next = stepped(said, step);

  return next !== null &&
    next !== 'refused' &&
    said.first !== null &&
    next.first === null &&
    next.asks
    ? {
        ...next,
        left: next.left + 1,
        boundUntil: Math.min(next.boundUntil, next.now),
      }
    : next;
};

interface History {
  readonly follower: Agent | null;
  // Juno proposed the task and a person accepted it, instead of starting it itself.
  readonly wasAccepted?: boolean;
  readonly steps: readonly Step[];
}

const walked = (from: Said, steps: readonly Step[]): Said => {
  let said = from;

  for (const step of steps) {
    const next = after(said, step);

    if (next === null) {
      throw new Error(`${step} cannot come then`);
    }

    said = next === 'refused' ? said : next;
  }

  return said;
};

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

const ASKED_AND_ANSWERED: readonly Step[] = ['the run asks', 'juno answers'];

const CORRECTED: readonly Step[] = [
  ...ASKED_AND_ANSWERED,
  'maya corrects the last answer of an agent',
];

const TAGGED_AND_ANSWERED: readonly Step[] = [
  'the run asks',
  'maya tags juno',
  'juno answers',
];

// What has happened on juno's task before the steps that are gone through.
const BEFORE: readonly (readonly Step[])[] = [
  ASKED_AND_ANSWERED,
  [...ASKED_AND_ANSWERED, ...ASKED_AND_ANSWERED],
  [...ASKED_AND_ANSWERED, ...ASKED_AND_ANSWERED, ...ASKED_AND_ANSWERED],
  [
    ...ASKED_AND_ANSWERED,
    ...ASKED_AND_ANSWERED,
    'maya tags milo',
    'the run asks',
    'milo answers',
  ],
  CORRECTED,
  [...CORRECTED, ...TAGGED_AND_ANSWERED],
  [
    ...CORRECTED,
    ...TAGGED_AND_ANSWERED,
    ...TAGGED_AND_ANSWERED,
    ...TAGGED_AND_ANSWERED,
  ],
  ['it fails', 'juno answers'],
  ['it fails', 'juno answers', 'it fails in another way', 'juno answers'],
  ['it fails', 'maya answers'],
  ['the run ends without a hand-over', 'juno answers'],
  ['maya tags milo', 'the run asks'],
  ['maya tags milo', 'the run asks', 'the 15 minutes pass'],
  ['maya tags juno', 'maya tags milo', 'the run asks', 'milo takes over'],
  [
    'maya tags juno',
    'the run asks',
    'the 15 minutes pass',
    'the timer runs',
    'maya tags milo',
    'milo takes over',
  ],
  [
    'maya tags juno',
    'the run asks',
    'juno passes it on',
    'maya tags milo',
    'milo takes over',
  ],
  [
    'maya tags juno',
    'the run asks',
    'maya tags milo',
    'all but the last millisecond of the 15 minutes passes',
    'milo takes over',
  ],
];

const HISTORIES: readonly History[] = [
  ...walks(begun(null), 3).map((steps) => ({ follower: null, steps })),
  ...walks(begun('juno'), 4).map((steps) => ({
    follower: 'juno' as const,
    steps,
  })),
  ...walks(begun('juno'), 3).map((steps) => ({
    follower: 'juno' as const,
    wasAccepted: true,
    steps,
  })),
  ...BEFORE.flatMap((before) =>
    walks(walked(begun('juno'), before), 3).map((steps) => ({
      follower: 'juno' as const,
      steps: [...before, ...steps],
    })),
  ),
];

interface Seen {
  readonly taken: boolean;
  readonly works: boolean;
  readonly asks: boolean;
  readonly follower: string | null;
  readonly first: string | null;
  readonly until: number;
  readonly asked: number;
  readonly left: number;
  readonly told: Reason | null;
  readonly denied: readonly (string | null)[];
  readonly heard: readonly Heard[];
  // Whom it told that the question is over for them, so that they need not wake up for it.
  readonly over: readonly string[];
}

// What the task tells of its questions, and which one it means by the time it was asked. Who ended a question counts:
// only a person takes one from the agent that has it, never an agent that takes the task over.
interface Heard {
  readonly what: Told;
  // Why the agent no longer has it.
  readonly why: LeftBecause | null;
  readonly askedAt: number;
  readonly at: number;
}

// Everything else that takes it from an agent means that no agent may answer it any more.
const WHY_LEFT: Partial<Record<Step, LeftBecause>> = {
  'juno passes it on': 'passed-on',
  'milo passes it on': 'passed-on',
  // An agent that was too late itself takes it from one that still had time.
  'juno takes over': 'too-late',
  'milo takes over': 'too-late',
  'the wake-up of juno for the question ends': 'run-failed',
};

// Whoever has it when its time is over was too late, whatever happens then and whenever the timer runs.
const whyLeft = (before: Said, step: Step, now: number): LeftBecause =>
  now >= before.until ? 'too-late' : (WHY_LEFT[step] ?? 'needs-a-person');

const heardOf = (
  before: Said,
  step: Step,
  next: Said,
  asked: { readonly now: number; readonly lastAnswered: number },
): readonly Heard[] => {
  const of = (
    what: Told,
    askedAt: number,
    why: LeftBecause | null = null,
  ): Heard => ({
    what,
    why,
    askedAt,
    at: next.now,
  });
  const had = before.first !== null && next.first === null;

  return [
    ...(!before.asks && next.asks
      ? [of(next.first ? 'asks its agent' : 'asks people', next.now)]
      : []),
    ...(had && next.asks
      ? [of('left', asked.now, whyLeft(before, step, next.now))]
      : []),
    ...(had && !next.asks && step.startsWith('maya')
      ? [of('taken', asked.now)]
      : []),
    ...(step === 'juno answers' || step === 'milo answers'
      ? [of('answered', asked.now)]
      : []),
    ...(step === 'maya corrects the last answer of an agent'
      ? [of('corrected', asked.lastAnswered)]
      : []),
  ];
};

const expectedOf = ({ follower, steps }: History): readonly Seen[] => {
  let said = begun(follower);
  let question = { now: 0, lastAnswered: 0 };

  return steps.map((step) => {
    const next = after(said, step);

    if (next === null) {
      throw new Error(`${step} cannot come then`);
    }

    const heard = next === 'refused' ? [] : heardOf(said, step, next, question);

    for (const { what, askedAt } of heard) {
      if (what === 'asks people' || what === 'asks its agent') {
        question = { ...question, now: askedAt };
      }
      if (what === 'answered') {
        question = { ...question, lastAnswered: askedAt };
      }
    }

    const { first } = said;

    said = next === 'refused' ? said : next;

    return {
      over: first !== null && first !== said.first ? [first] : [],
      taken: next !== 'refused',
      works: said.run === 'works',
      asks: said.asks,
      follower: said.follower,
      first: said.first,
      until: said.until,
      asked: said.asked,
      left: said.left,
      heard,
      told: said.told,
      denied: AGENTS.map((agent) => deniedTo(said, agent)),
    };
  });
};

// ---- The task ----

const WHAT = (event: unknown): readonly [Told, Date, Date] | null => {
  if (event instanceof TaskAsked) {
    return [
      event.agentFirst ? 'asks its agent' : 'asks people',
      event.at,
      event.at,
    ];
  }
  if (event instanceof TaskAskLeftToPeople) {
    return ['left', event.askedAt, event.at];
  }
  if (event instanceof TaskQuestionTaken) {
    return ['taken', event.askedAt, event.at];
  }
  if (event instanceof TaskAnsweredByAgent) {
    return ['answered', event.askedAt, event.at];
  }

  return event instanceof TaskAgentAnswerCorrected
    ? ['corrected', event.askedAt, event.at]
    : null;
};

const TOLD: readonly (readonly [RegExp, Reason])[] = [
  [/The station failed again\./, 'failed-again'],
  [/The run ended without a hand-over again\./, 'raised-again'],
  [/A person corrected an agent’s last answer/, 'corrected'],
  [/Agents gave the last 3 answers here/, 'three-in-a-row'],
];

const toldOn = (task: Task): Reason | null => {
  const words = task.pendingAsk?.body.value ?? '';

  return TOLD.find(([each]) => each.test(words))?.[1] ?? null;
};

const routingAt = (now: Date) =>
  new RunRouting(
    { placementsAt: async () => [] },
    { runIdFor: async () => RunId.of('run_next') },
    { now: () => now, sleep: async () => {} },
    pullRequestChecks(),
  );

const passesTo = (task: Task): string => {
  const word = LINE.optionsFrom(task.stationId).find(
    (option) => option.word !== 'done' && option.word !== 'review',
  )?.word;

  if (word === undefined) {
    throw new Error('the station passes its work nowhere');
  }

  return word;
};

const FAILS = {
  'it fails': 'exited',
  'it fails in another way': 'runner-lost',
} as const;

const changed = async (
  before: Task,
  step: Step,
  now: Date,
  n: number,
): Promise<Task> => {
  const task = before.wantsRun(LINE)
    ? before.assignRun(RunId.of(`run_${n}`), LINE)
    : before;
  const run = task.currentRunId ?? RunId.of('run_none');
  const maya = actingAs(PEOPLE.maya);
  const said = (words: string, voice: Voice) => ({
    line: LINE,
    body: TaskNoteBody.of(words),
    at: now,
    voice,
  });
  const byMaya = said('Go on with it.', Voice.person(PEOPLE.maya));
  const by = (agent: Agent) => said('Users.', Voice.agent(SPEAKING[agent]));
  const tagging = (agent: Agent) =>
    task.tagAgents([SPEAKING[agent]], byMaya, maya, TEAM);
  const ended = async (how: {
    failure?: 'exited' | 'runner-lost';
    stopped?: boolean;
    handover?: Handover;
  }) =>
    routingAt(now).routed(
      HandoverFor.after({
        outcome: RunResult.of({
          exitCode: how.failure ? 1 : 0,
          failure: how.failure ?? null,
          message: null,
          stopped: how.stopped ?? false,
        }),
        handover: how.handover ?? null,
        line: LINE,
        currentStation: task.stationId,
        stopRequested: how.stopped ?? false,
      }),
      task,
      LINE,
      run,
    );

  switch (step) {
    case 'the run asks':
      return task.putToAPerson(run, said('Which table?', Voice.station(run)));
    case 'it fails':
    case 'it fails in another way':
      return task.awaitingReview
        ? task.failed(
            TaskFailure.fromRun(FAILS[step]),
            said('It failed.', Voice.station()),
            null,
            LINE,
          )
        : ended({ failure: FAILS[step] });
    case 'the run ends without a hand-over':
      return ended({});
    case 'maya stops the run':
      return ended({ stopped: true });
    case 'the run passes the task to the next station':
      return ended({
        handover: Handover.of({ next: passesTo(task), note: 'Look at it.' }),
      });
    case 'maya answers':
      return task.answerAs(maya, openFrom(task), byMaya);
    case 'maya writes to the run':
      return task.receiveMessage(null, byMaya, null, maya);
    case 'maya corrects the last answer of an agent':
      return task.corrected(byMaya, maya, TEAM);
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
    case 'all but the last millisecond of the 15 minutes passes':
    case 'the 15 minutes pass':
      return task;
    case 'the timer runs':
      return task.leftToPeople(null, now, null);
    case 'the wake-up of juno for the question ends': {
      const { pendingAsk } = task;

      return pendingAsk
        ? task.leftBy(SPEAKING.juno.id, pendingAsk.position, now, 'run-failed')
        : task;
    }
  }
};

const RULE = 'an agent answers only while no reason leaves it to people';
const STORED = 'what is stored of it can be loaded again';
const KNOWN = 'Insights is checked with each life of a question';

oracleProperty({
  id: 'work-agents-answers',
  law: {
    statement:
      'What a task asks goes first to the agent that follows it, which has 15 minutes for it, counted by the time of its answer and not by when a timer runs. It goes to people at once, and no agent can answer it, after a person stopped the run, when the station fails again in the same kind of way, or Spotlight finds the same problem again, after the work went on in the conversation that is open there, until a person has answered a question after they corrected an agent, and when agents gave the last three answers, whichever agents they were. An answer, a message or a correction of a person starts that count again. For an answer it must be known who the person is. A move of the line to another station does not. Only an agent that a person tags on the task after the question, or after the stop, can answer in spite of all that, and that agent alone. An agent that takes the task over gets no new time for the open question unless a person tagged it there since. The 15 minutes bind the agent that had the question first, and are over for it once people have the question, whoever gets time for it later. One that could answer before it took the task over still can afterwards. When the wake-up of an agent ends, it leaves only a question that this agent has. What the task tells others of a question keeps to that: it says that an agent has it first only where one does, that it was left to people when an agent no longer has it, and why: the agent passed it on, was too late, or people have to answer it now, and once its 15 minutes are over always that it was too late, and that a person took it only when a person ended it while an agent had it, never when an agent takes the task over or answers. It tells the agent that had it, and only that one, once, when the question is over for it, whatever the reason. Where an agent would have been first, people read why the question is theirs under it, and not under one that they get back from an agent.',
    authority:
      "The owner's decisions on the limits of what agents answer. task.first-responder.spec.ts, 'Task that limits what agents answer'.",
    limits:
      'One task with one or two stations, which juno started, or proposed and maya accepted. Its history starts new or with up to twelve steps, and goes on for up to three steps, or four where juno has the task from the start. Approvals, connections and holds, which no agent answers anyway, and moves by hand are in task.first-responder.spec.ts. That a late answer becomes advice is in task-questions.service.spec.ts. What is stored, and the inbox, are in agent-answers-first.e2e-spec.ts. Every kind of stop is in work-stopped-answers.',
  },
  owns: [
    'src/contexts/work/domain/services/agents-answers.ts#AgentsAnswers.withheld',
    'src/contexts/work/domain/services/agents-answers.ts#AgentsAnswers.wanted',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.answerDenied',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.takenOver',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.leftBy',
  ],
  histories: HISTORIES,
  label: ({ follower, wasAccepted, steps }) =>
    [
      `${follower ?? 'nobody'}'s task${wasAccepted === true ? ', which maya accepted' : ''}`,
      ...steps,
    ].join('; '),
  model: expectedOf,
  driver: noting(async ({ follower, wasAccepted, steps }, observe) => {
    let task = Task.add({
      line: LINE,
      at: stationAt('implementation').id,
      title: TaskTitle.of('Fix the login'),
      rank: RANK,
      ...(wasAccepted === true
        ? {
            createdBy: PEOPLE.maya,
            proposedBy: follower && {
              agent: SPEAKING[follower],
              fromOutside: false,
            },
          }
        : {
            startedByAgent: follower && AgentStart.onItsOwn(SPEAKING[follower]),
          }),
      now: START,
      newId: () => 'task_1',
    });
    const shown: Seen[] = [];
    const lives: Told[][] = [];
    // By the time it was asked, the latest one last.
    const questions = new Map<number, Told[]>();
    let now = START;
    let asked = 0;
    let left = 0;

    for (const [index, step] of steps.entries()) {
      let taken = true;
      const until = +(task.firstResponder?.until ?? now);

      if (ASKING.includes(step) && !task.waitsOnAQuestion) {
        now = new Date(+now + 1);
      }
      if (step === 'the 15 minutes pass') {
        now = new Date(until);
      }
      if (step === 'all but the last millisecond of the 15 minutes passes') {
        now = new Date(until - 1);
      }

      try {
        task = await changed(task, step, now, index);
      } catch (error) {
        if (!(error instanceof InvalidTaskTransitionError)) {
          throw error;
        }
        taken = false;
      }

      const events = taken ? task.pullEvents() : [];

      asked += events.filter((event) => event instanceof TaskAskedAgent).length;
      left += events.filter(
        (event) => event instanceof TaskAskLeftToPeople,
      ).length;

      const heard = events.flatMap((event): readonly Heard[] => {
        const what = WHAT(event);

        return what
          ? [
              {
                what: what[0],
                why:
                  event instanceof TaskAskLeftToPeople ? event.because : null,
                askedAt: +what[1] - +START,
                at: +what[2] - +START,
              },
            ]
          : [];
      });

      for (const { what, askedAt } of heard) {
        if (what === 'asks people' || what === 'asks its agent') {
          const life = [what];

          lives.push(life);
          questions.set(askedAt, life);
        } else {
          questions.get(askedAt)?.push(what);
        }
      }

      const { firstResponder } = task;

      shown.push({
        over: events.flatMap((event) =>
          event instanceof TaskQuestionOverForAgent ? [event.agent.value] : [],
        ),
        taken,
        works: task.wantsRun(LINE) || (task.running && !task.awaitingReview),
        asks: task.waitsOnAQuestion,
        follower: task.follower?.id.value ?? null,
        first: firstResponder?.agent.id.value ?? null,
        until: firstResponder ? +firstResponder.until - +START : 0,
        asked,
        left,
        heard,
        told: toldOn(task),
        denied: AGENTS.map((agent) =>
          task.answerDenied(SPEAKING[agent].id, now),
        ),
      });
    }

    observe('steps', shown);
    observe('loads', loadable(task));
    observe(
      'unknown lives',
      lives.filter((life) => !isKnownLife(life)),
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs('steps', RULE, seen(observations, 'steps'), expected) ??
    differs('loads', STORED, seen(observations, 'loads'), true) ??
    differs('unknown lives', KNOWN, seen(observations, 'unknown lives'), []) ??
    pass,
  calibrations: [
    {
      name: 'its agent answers too late',
      law: RULE,
      history: {
        enumerated: HISTORIES.findIndex(
          ({ follower, steps }) =>
            follower === 'juno' &&
            steps.join() === 'the run asks,the 15 minutes pass,juno answers',
        ),
      },
      corrupt: saying('steps', []),
    },
    {
      name: 'it cannot be loaded',
      law: STORED,
      history: { enumerated: 0 },
      corrupt: saying('loads', false),
    },
    {
      name: 'it lives a life that Insights is not checked with',
      law: KNOWN,
      history: { enumerated: 0 },
      corrupt: saying('unknown lives', [['taken']]),
    },
  ],
});

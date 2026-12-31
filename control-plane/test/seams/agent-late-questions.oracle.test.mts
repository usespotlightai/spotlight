// A question of a task wakes Juno. How long may that take before people answer instead, and what does it cost?
//
//   it gets a run, a runner takes it, 10 minutes pass    // → stopped: people have the question
//   the same, but it pushed or started a task meanwhile    // → it goes on
//   the same, but the question was answered meanwhile    // → it goes on
//   it is only to say what it thinks of a request, 10 minutes pass    // → stopped: people decide without that
//   a routine shares the wake-up    // → it goes on
//   it gets a run, no runner takes it for 15 minutes    // → cancelled, and costs nothing
//   it is stopped, its price comes    // → what it cost. When no price ever comes: $0.50, an estimate
import type { WakeUpAdmitted } from '@agents/domain/events/wake-up-admitted.event';
import type { WakeUpCancelled } from '@agents/domain/events/wake-up-cancelled.event';
import { firstOf } from '@shared-kernel/domain/item-at';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { AgentWork, JUNO, MINUTE } from './agent-work-in-memory';
import { noting, saying, seen, sequences } from './histories';

const WOKEN_BY = [
  'a question',
  'two questions',
  'a request to look at',
  'a question and a routine',
  'a tag',
] as const;

type WokenBy = (typeof WOKEN_BY)[number];

const STEPS = [
  'it gets a run',
  'a runner takes it',
  'its runner is lost',
  '5 minutes pass',
  '10 minutes pass',
  'the question is answered',
  'it leaves something behind',
  'a person stops it',
  'it ends',
  'its price comes',
] as const;

type Step = (typeof STEPS)[number] | '3 hours pass';

// What happens after Spotlight looked at the run, and before it stops it.
type Meanwhile = 'nothing' | 'it ends' | 'a runner takes it';

interface History {
  readonly wokenBy: WokenBy;
  readonly steps: readonly Step[];
  readonly meanwhile: Meanwhile;
}

const BEGUN: readonly (readonly Step[])[] = [
  [],
  ['it gets a run'],
  ['it gets a run', 'a runner takes it'],
];

const beginning = (most: number): readonly (readonly Step[])[] =>
  BEGUN.flatMap((begun) =>
    sequences<Step>(STEPS, most).map((rest) => [...begun, ...rest]),
  );

const HISTORIES: readonly History[] = [
  ...beginning(4).map((steps) => ({
    wokenBy: 'a question' as const,
    steps,
    meanwhile: 'nothing' as const,
  })),
  ...WOKEN_BY.flatMap((wokenBy) =>
    beginning(3).map((steps) => ({
      wokenBy,
      steps,
      meanwhile: 'nothing' as const,
    })),
  ),
  ...(['it ends', 'a runner takes it'] as const).flatMap((meanwhile) =>
    beginning(3).map((steps) => ({
      wokenBy: 'a question' as const,
      steps,
      meanwhile,
    })),
  ),
];

// Its price comes long after its end, if it does.
const AT_LAST: readonly Step[] = [
  '3 hours pass',
  'it ends',
  '3 hours pass',
  '3 hours pass',
  'its price comes',
];

const PASSES: Readonly<Partial<Record<Step, number>>> = {
  '5 minutes pass': 5,
  '10 minutes pass': 10,
  '3 hours pass': 181,
};

// ---- What must become of it ----

type Charge = 'reserved' | 'none' | '$0.50' | '$3';

interface After {
  readonly wakeUp: 'open' | 'took too long' | 'lapsed' | 'ended';
  readonly charge: Charge;
  readonly stops: number;
}

const mustBecome = ({
  wokenBy,
  steps,
  meanwhile,
}: History): readonly After[] => {
  const isOnlyAsked =
    wokenBy === 'a question' ||
    wokenBy === 'two questions' ||
    wokenBy === 'a request to look at';
  let now = 0;
  let run: 'none' | 'queued' | 'works' | 'ended' = 'none';
  let runSince = 0;
  let beganAt: number | null = null;
  let endedAt = 0;
  let isAnswered = false;
  let leftSomething = false;
  let isAskedToStop = false;
  let isRaced = false;
  let after: After = {
    wakeUp: 'open',
    // What a person asks for by a tag is not the agent's own work.
    charge: wokenBy === 'a tag' ? 'none' : 'reserved',
    stops: 0,
  };

  const isOver = (): boolean => after.wakeUp !== 'open';

  const closes = (wakeUp: After['wakeUp']): void => {
    after = {
      ...after,
      wakeUp,
      charge: beganAt === null ? 'none' : after.charge,
    };
  };

  const ends = (): void => {
    if (run === 'queued' || run === 'works') {
      run = 'ended';
      endedAt = now;
    }
  };

  const begins = (): void => {
    run = 'works';
    beganAt ??= now;
  };

  // What happened meanwhile counts first. It happens once.
  const isTooLate = (): boolean => {
    if (meanwhile === 'nothing' || isRaced) {
      return false;
    }

    isRaced = true;

    if (meanwhile === 'it ends') {
      ends();

      return true;
    }

    const waited = run === 'queued';

    if (waited) {
      begins();
    }

    return waited && beganAt === now;
  };

  const looks = (): void => {
    const waits = run === 'none' || (run === 'queued' && beganAt === null);

    if (
      !isOver() &&
      (run === 'none' || run === 'ended') &&
      now - runSince > 120
    ) {
      closes('lapsed');
    }

    // A price that is overdue is given up on.
    if (
      isOver() &&
      run === 'ended' &&
      after.charge === 'reserved' &&
      now - endedAt >= 180
    ) {
      after = { ...after, charge: '$0.50' };
    }

    if (
      !isOver() &&
      isOnlyAsked &&
      run !== 'ended' &&
      !isAskedToStop &&
      (waits
        ? now - runSince >= 15
        : beganAt !== null &&
          now - beganAt >= 10 &&
          !isAnswered &&
          !leftSomething) &&
      (run === 'none' || !isTooLate())
    ) {
      after = { ...after, stops: after.stops + (run === 'none' ? 0 : 1) };

      // Its runner ends it a moment later. One that waits in the queue ends at once.
      if (run === 'works') {
        isAskedToStop = true;
      } else {
        ends();
      }

      closes('took too long');
    }
  };

  const DOES: Readonly<Partial<Record<Step, () => void>>> = {
    'it gets a run': () => {
      if (run === 'none' && !isOver()) {
        run = 'queued';
        runSince = now;
      }
    },
    'a runner takes it': () => {
      if (run === 'queued') {
        begins();
      }
    },
    'its runner is lost': () => {
      run = run === 'works' ? 'queued' : run;
    },
    'the question is answered': () => {
      isAnswered = true;
    },
    'it leaves something behind': () => {
      leftSomething ||= run === 'works';
    },
    'a person stops it': () => {
      isAskedToStop ||= run === 'works' || run === 'queued';
    },
    // One that ended before its end was heard is heard of now.
    'it ends': () => {
      ends();

      if (run === 'ended' && !isOver()) {
        closes('ended');
      }
    },
    'its price comes': () => {
      if (run === 'ended' && after.charge !== 'none' && beganAt !== null) {
        after = { ...after, charge: '$3' };
      }
    },
  };

  return [...steps, ...AT_LAST].map((step) => {
    now += PASSES[step] ?? 0;
    DOES[step]?.();

    if (step in PASSES) {
      looks();
    }

    return after;
  });
};

// ---- What becomes of it ----

const CAUSES = {
  'a question': [['task-asked', 'task-asked:task_1:3']],
  'two questions': [
    ['task-asked', 'task-asked:task_1:3'],
    ['task-asked', 'task-asked:task_2:1'],
  ],
  'a request to look at': [['view-asked', 'view-asked:task_1:3']],
  'a question and a routine': [
    ['task-asked', 'task-asked:task_1:3'],
    ['routine', 'routine:routine_1:1'],
  ],
  'a tag': [['task-tagged', 'task-tagged:task_1:3']],
} as const;

const RUN = 'run_1';

const becomes = async (
  { wokenBy, steps, meanwhile }: History,
  observe: (checkpoint: string, value: unknown) => void,
): Promise<void> => {
  const work = new AgentWork(new Date('2027-01-05T09:00:00.000Z'), 50);
  let isAnswered = false;
  let leftSomething = false;
  let isRaced = false;

  work.isStuck = (runId, questions, agent) => {
    if (
      agent !== JUNO.value ||
      runId !== RUN ||
      questions.join() !== CAUSES[wokenBy].map(([, key]) => key).join()
    ) {
      throw new Error(`Asked about ${agent}, ${runId}, ${questions.join()}`);
    }

    return !isAnswered && !leftSomething;
  };

  for (const [kind, key] of CAUSES[wokenBy]) {
    await work.wakes({
      agentId: JUNO,
      place: { kind: 'main' },
      cause: { kind, key, subject: 'Fix the build', instruction: null },
    });
  }

  await work.delivered();

  const admitted = work.told.filter(({ kind }) => kind === 'wake-up.admitted');
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  const wakeUpId = (firstOf(admitted) as WakeUpAdmitted).wakeUpId.value;

  let hasRun = false;
  const life = () => work.lifeOf(RUN);
  const isAlive = (): boolean => hasRun && !life().ended;
  const taken = (): void => {
    if (isAlive()) {
      work.runIs(RUN, {
        ...life(),
        started: true,
        startedAt: life().startedAt ?? work.now,
        waitsAgain: false,
      });
    }
  };
  const works = (): boolean =>
    isAlive() && life().started && life().waitsAgain !== true;

  work.stopping = () => {
    if (isRaced || meanwhile === 'nothing') {
      return;
    }

    isRaced = true;

    if (meanwhile === 'it ends') {
      work.runIs(RUN, { ...life(), ended: true });
    } else {
      taken();
    }
  };

  const DOES: Readonly<Partial<Record<Step, () => Promise<void> | void>>> = {
    'it gets a run': async () => {
      if (!hasRun && (await work.starts(wakeUpId, RUN)) === 'started') {
        hasRun = true;
        work.runIs(RUN, { started: false, ended: false });
      }
    },
    'a runner takes it': taken,
    'its runner is lost': () => {
      if (works()) {
        work.runIs(RUN, { ...life(), waitsAgain: true });
      }
    },
    'the question is answered': () => {
      isAnswered = true;
    },
    'it leaves something behind': () => {
      leftSomething ||= works();
    },
    'a person stops it': () => {
      if (isAlive()) {
        work.runIs(RUN, { ...life(), stopRequested: true });
      }
    },
    'it ends': async () => {
      if (hasRun) {
        work.runIs(RUN, { ...life(), ended: true });
        await work.ends(RUN);
      }
    },
    'its price comes': () => {
      if (hasRun && life().ended) {
        work.costs(RUN, {
          harness: life().started ? { amount: 3, currency: 'USD' } : null,
          metered: { calls: 0, cost: null },
        });
      }
    },
  };

  const after: After[] = [];

  for (const step of [...steps, ...AT_LAST]) {
    await DOES[step]?.();

    const minutes = PASSES[step];

    if (minutes !== undefined) {
      work.now = new Date(work.now.getTime() + minutes * MINUTE);
      await work.looksAfter();
    }

    await work.delivered();

    const wakeUp = firstOf(work.wakeUps);
    const charge = firstOf(work.spends.flatMap((spend) => spend.charges));

    after.push({
      wakeUp:
        wakeUp?.state === 'cancelled'
          ? 'took too long'
          : wakeUp?.state === 'lapsed' || wakeUp?.state === 'ended'
            ? wakeUp.state
            : 'open',
      charge:
        charge === undefined
          ? 'none'
          : charge.state === 'reserved'
            ? 'reserved'
            : charge.dollars === 3
              ? '$3'
              : '$0.50',
      stops: work.stopped.length,
    });
  }

  observe('after each step', after);
  observe(
    'told',
    work.told.flatMap((each) =>
      each.kind === 'wake-up.cancelled'
        ? // oxlint-disable-next-line typescript/no-unsafe-type-assertion
          [(each as WakeUpCancelled).because]
        : [],
    ),
  );
};

oracleProperty({
  id: 'agent-late-questions',
  law: {
    statement:
      'A run that only questions of tasks woke is stopped 10 minutes after a runner first took it, when a question is still open and it left nothing behind, so that people answer. So is one that is only to say what it thinks of a request that people decide on. A run that waits for a runner for 15 minutes after its wake-up was let go, or got its newest run, is cancelled. One that did something, whose question was answered, that shares its wake-up with anything else, that a person already stops, or that ends or begins at the very moment, is left alone. It is told once that the wake-up took too long, and as nothing else. The agent still pays the price of a stopped run when it comes, $0.50 when none comes for three hours, and nothing for one that never began.',
    authority:
      "The plan of the owner for reliable agents, part 5: 'Ten minutes after it first started, a run that was woken only by questions of tasks is stopped if a question is still open and it left nothing behind. One that did something goes on. One that still waits for a runner 15 minutes after it was let go is cancelled.' RunCharges: 'Charges an agent for what it does by itself: first a reservation, then the price of the run.'",
    limits:
      'Whether a question is open and what a run left behind is what Work says: see work-run-left-behind. A run that was handed on because a person wrote first is that of agent-wake-up-turns. Time passes in steps of 5 minutes at least, and Spotlight looks after each.',
  },
  owns: [
    'src/contexts/agents/application/services/late-questions.service.ts#LateQuestions.giveUp',
    'src/contexts/agents/domain/services/question-time.ts#QuestionTime',
    'src/contexts/agents/domain/aggregates/wake-up.aggregate.ts#WakeUp.isLimitedInTime',
  ],
  histories: HISTORIES,
  label: ({ wokenBy, steps, meanwhile }) =>
    `${wokenBy} wakes it${meanwhile === 'nothing' ? '' : `, and as it is stopped ${meanwhile}`}: ${steps.join(', ') || 'nothing happens'}`,
  resolve: (history: History) => history,
  model: mustBecome,
  driver: noting(becomes),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'after each step',
      'it is stopped when it takes too long, and costs what it cost',
      seen(observations, 'after each step'),
      expected,
    ) ??
    differs(
      'told',
      'it is told once that it took too long',
      seen(observations, 'told'),
      expected.some(({ wakeUp }) => wakeUp === 'took too long')
        ? ['took-too-long']
        : [],
    ) ??
    pass,
  calibrations: [
    {
      name: 'it never stops',
      law: 'it is stopped when it takes too long, and costs what it cost',
      history: { enumerated: 0 },
      corrupt: saying('after each step', []),
    },
    {
      name: 'it is told twice',
      law: 'it is told once that it took too long',
      history: { enumerated: 0 },
      corrupt: saying('told', ['took-too-long', 'took-too-long']),
    },
  ],
});

// An idle sandbox asks for the next run: the one of a task for a run of that task, and a warm one for the first run of a task on its line.
//
//   the task has a run, and the sandbox still fits it        // → the sandbox works on it
//   the task has a run that needs a GPU, on Bob's host       // → the sandbox closes, so the run can go elsewhere
//   the sandbox was made from an older image, and a run of its task waits    // → it closes for a new one
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';
import {
  type Asking,
  type Box,
  type Fault,
  FAULTS,
  type Host,
  type RunToDo,
  workWaiting,
  type World,
} from './host-claims';

const KINDS = ['of its task', 'warm', 'warm for an earlier setup'] as const;

// The run of the task that the sandbox is of, or that a warm one could take.
const MINE = [
  'none',
  'any host does',
  'needs a GPU',
  'names the image that is gone',
  'its files are stored',
  'its task has a sandbox elsewhere',
  'its task has a requested sandbox',
] as const;

interface History {
  readonly kind: (typeof KINDS)[number];
  readonly mine: (typeof MINE)[number];
  // A younger first run on the same line, and one on another line with the same setup.
  readonly younger: boolean;
  readonly plain: boolean;
  readonly host: Host;
  readonly image: 'as it is' | 'older' | 'gone';
  readonly fault: Fault;
}

const either = [false, true];

const histories = KINDS.flatMap((kind) =>
  MINE.filter(
    (mine) =>
      kind !== 'of its task' ||
      (mine !== 'its task has a sandbox elsewhere' &&
        mine !== 'its task has a requested sandbox'),
  ).flatMap((mine) =>
    either.flatMap((younger) =>
      either.flatMap((plain) =>
        (['Ada', 'Bob', 'Dan'] as const).flatMap((host) =>
          (['as it is', 'older', 'gone'] as const).flatMap((image) =>
            (image === 'as it is' && host !== 'Dan'
              ? FAULTS
              : (['nothing'] as const)
            ).map((fault): History => ({
              kind,
              mine,
              younger,
              plain,
              host,
              image,
              fault,
            })),
          ),
        ),
      ),
    ),
  ),
);

const worldOf = ({ kind, mine, younger, plain, host }: History): World => {
  const line = 'line_1';
  const own: RunToDo = {
    name: 'mine',
    line,
    gpu: mine === 'needs a GPU',
    gone: mine === 'names the image that is gone',
    archived: mine === 'its files are stored',
  };
  const empty: Omit<Box, 'id'> = {
    task: null,
    line: null,
    state: 'idle',
    on: host,
    run: null,
  };

  return {
    runs: [
      ...(mine === 'none' ? [] : [own]),
      ...(younger ? [{ name: 'younger', line }] : []),
      ...(plain ? [{ name: 'plain', line: 'line_2' }] : []),
    ],
    boxes: [
      kind === 'of its task'
        ? { ...empty, id: 'sandbox', task: 'mine' }
        : {
            ...empty,
            id: 'sandbox',
            line,
            outdated: kind === 'warm for an earlier setup',
          },
      ...(mine === 'its task has a sandbox elsewhere'
        ? [{ ...empty, id: 'elsewhere', task: 'mine', on: 'Bob' as const }]
        : []),
      ...(mine === 'its task has a requested sandbox'
        ? [
            {
              ...empty,
              id: 'requested',
              task: 'mine',
              state: 'requested' as const,
              on: null,
            },
          ]
        : []),
    ],
    check: false,
  };
};

const askingOf = ({ host, image }: History): Asking => ({
  host,
  into: 'sandbox',
  ...(image === 'as it is' ? {} : { image }),
});

// ---- What the rules say ----

const expectedOf = (history: History) => {
  const { kind, mine, host, image, fault } = history;
  const { runs, boxes } = worldOf(history);
  const state = new Map(runs.map((each) => [each.name, 'queued']));
  const handedBack: string[] = [];
  const moved: string[] = [];
  const drainedFor: string[] = [];
  let sandbox = `idle ${host}`;
  let rival = 'none';
  let isToFail = fault;

  const fails = (each: Fault): boolean => {
    const does = isToFail === each;

    isToFail = does ? 'nothing' : isToFail;

    return does;
  };
  const isWaiting = (name: string): boolean => state.get(name) === 'queued';
  const fits = (run: RunToDo): boolean =>
    run.gone !== true && (run.gpu !== true || host === 'Ada');
  const isOfATaskWithASandbox =
    kind === 'of its task' || mine === 'its task has a sandbox elsewhere';
  // The first runs that a warm sandbox saves the setup: another placement is another setup.
  const isFirst = ({ name, line, archived, gpu, gone }: RunToDo): boolean =>
    line === 'line_1' &&
    gpu !== true &&
    gone !== true &&
    archived !== true &&
    !(name === 'mine' && isOfATaskWithASandbox);

  // Whether a run waits that this host could begin afresh. The oldest first run is left to the warm sandbox, as that one is ready.
  const isAnyWaiting = (): boolean => {
    const left =
      kind === 'warm' && sandbox.startsWith('idle')
        ? runs.find((each) => isWaiting(each.name) && isFirst(each))
        : undefined;

    return runs.some(
      (each) =>
        isWaiting(each.name) &&
        fits(each) &&
        !(each.name === 'mine' && isOfATaskWithASandbox) &&
        each !== left,
    );
  };
  const mayTake = (run: RunToDo): boolean =>
    isWaiting(run.name) &&
    fits(run) &&
    (kind === 'of its task'
      ? run.name === 'mine'
      : kind === 'warm' &&
        isFirst(run) &&
        !(run.name === 'mine' && mine === 'its task has a requested sandbox'));

  const asked = (): string => {
    // It is in use or closing, so it takes none.
    if (!sandbox.startsWith('idle')) {
      return 'nothing';
    }
    // It is of another workspace than the host that says it has it.
    if (host === 'Dan') {
      return image === 'gone' ? 'image-unreported' : 'nothing';
    }
    const own = runs.find((each) => each.name === 'mine');

    if (kind !== 'of its task' && image !== 'as it is') {
      sandbox = `closing ${host}`;

      return 'nothing';
    }
    if (kind === 'of its task' && own && isWaiting('mine')) {
      const isInTheWay =
        image === 'gone' ? own.gone !== true : !fits(own) || image === 'older';

      if (isInTheWay) {
        sandbox = `closing ${host}`;

        if (image === 'gone' || fits(own)) {
          moved.push('mine');
        }

        return 'nothing';
      }
    }
    if (image !== 'as it is') {
      return 'nothing';
    }

    for (const run of runs.filter(mayTake)) {
      if (fails('another host asks at once')) {
        rival = asked();
      }
      if (!isWaiting(run.name)) {
        continue;
      }
      if (fails('the hooks refuse the run')) {
        state.set(run.name, 'failed');
        break;
      }
      if (fails('the hooks do not answer')) {
        return 'nothing';
      }
      const isBroken =
        fails('the runner is spent') || fails('the sandboxes fail');

      if (
        isBroken ||
        fails('the sandbox is lost') ||
        !sandbox.startsWith('idle')
      ) {
        handedBack.push(`${run.name} of ws_1, attempt 1`);

        return isBroken ? 'an error' : 'nothing';
      }
      state.set(run.name, `with ${host}`);
      sandbox = `busy ${host} ${run.name}`;

      return `works on ${run.name} in sandbox, again`;
    }
    if (isAnyWaiting()) {
      drainedFor.push(host);
    }

    return 'nothing';
  };

  return {
    said: asked(),
    rival,
    runs: Object.fromEntries(state),
    boxes: Object.fromEntries(
      boxes.map((each) => [
        each.id,
        each.id === 'sandbox'
          ? sandbox
          : [each.state, each.on].filter((part) => part !== null).join(' '),
      ]),
    ),
    handedBack,
    moved,
    drainedFor,
    idle: [],
  };
};

oracleProperty({
  id: 'runs-sandbox-claims',
  law: {
    statement:
      'An idle sandbox of a task takes only a run of that task, and a warm one only the first run of a task on its line, with the setup it was made for, whose task has no sandbox and no stored files. One that a run of its task cannot use closes, and so does one whose image was replaced or is gone, once a run waits that needs another: a warm one at once. A sandbox that finds nothing makes room if another run waits for the host. If anything goes wrong, the run waits again, and its runner is let go. Two asks at once never give two runs to one sandbox.',
    authority:
      "claim-host-work.handler.spec.ts names each case. sandboxes.service.ts: 'Draining a sandbox that cannot take its queued run'. host-warm-slots.service.ts: 'Draining an idle sandbox early so a queued run can take its slot'.",
    limits:
      'One sandbox that asks once, or twice at the same moment. Which idle sandbox makes room is in the runner-slot oracles. The sandboxes are a stand-in; sandbox-takes-runs holds the real ones. That it waits for a run of its task to come is in runs-long-polls.',
  },
  owns: [
    'src/contexts/runs/application/commands/handlers/claim-host-work.handler.ts#ClaimHostWorkHandler',
    'src/contexts/runs/application/services/run-claims.service.ts#RunClaims',
    'src/contexts/runs/domain/services/claim-order.ts#ClaimOrder',
    'src/contexts/runs/application/services/runner-update-marks.service.ts#RunnerUpdateMarks',
  ],
  histories,
  label: ({ kind, mine, younger, plain, host, image, fault }) =>
    `a sandbox ${kind} on the host of ${host}, image ${image}, its run: ${mine}${younger ? ', a younger one' : ''}${plain ? ', one of another line' : ''}; ${fault} goes wrong`,
  model: expectedOf,
  driver: noting(async (history: History, observe) => {
    const work = workWaiting(worldOf(history));
    const asking = askingOf(history);
    const said = await work.asks(asking, {
      fault: history.fault,
      rival: asking,
    });

    observe('outcome', {
      said,
      rival: work.rival(),
      runs: work.runs(),
      boxes: work.boxes(),
      handedBack: work.handedBack,
      moved: work.moved,
      drainedFor: work.drainedFor,
      idle: work.idle(),
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'outcome',
      'a sandbox takes the runs that are for it',
      seen(observations, 'outcome'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'nothing is said',
      law: 'a sandbox takes the runs that are for it',
      history: { enumerated: 0 },
      corrupt: saying('outcome', null),
    },
  ],
});

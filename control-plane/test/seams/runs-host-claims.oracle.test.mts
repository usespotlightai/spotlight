// A host that has room asks for work, and so do others at the same moment. What waits is runs, checks, and sandboxes to start.
//
//   Ada and Bob ask at once, and one run waits             // → one of them gets it
//   Ada gets a run, and no sandbox can be had for it       // → it waits again, and the next host gets it
//   Dan of another workspace asks                          // → nothing
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';
import {
  type Box,
  type Fault,
  FAULTS,
  type Host,
  HOSTS,
  type RunToDo,
  workWaiting,
  type World,
} from './host-claims';

const LIVE: RunToDo = { name: 'live' };
const PLAIN: RunToDo = { name: 'plain' };
const GPU: RunToDo = { name: 'gpu', gpu: true };
const OTHERS: RunToDo = { name: 'others', workspace: 'ws_2' };
const FIRST: RunToDo = { name: 'first', line: 'line_1' };
const SECOND: RunToDo = { name: 'second', line: 'line_1' };
const LATER: RunToDo = { name: 'first', line: 'line_1', archived: true };

const boxFor = (over: Partial<Box> & Pick<Box, 'id'>): Box => ({
  task: null,
  line: null,
  state: 'requested',
  on: null,
  run: null,
  ...over,
});

const LIVE_BOX = boxFor({
  id: 'sandbox_live',
  task: 'live',
  state: 'idle',
  on: 'Bob',
});
const REQUESTED_BOX = boxFor({ id: 'sandbox_gpu', task: 'gpu' });
const WARM_REQUESTED = boxFor({ id: 'warm_requested', line: 'line_2' });
const WARM_READY = boxFor({
  id: 'warm_ready',
  line: 'line_1',
  state: 'idle',
  on: 'Bob',
});

interface History extends World {
  readonly host: Host;
  readonly fault: Fault;
}

const either = [false, true];

const WORLDS = either.flatMap((live) =>
  [[], [FIRST], [LATER], [FIRST, SECOND], [LATER, SECOND]].flatMap((ofLine) =>
    either.flatMap((plain) =>
      either.flatMap((gpu) =>
        either.flatMap((others) =>
          either.flatMap((requested) =>
            either.flatMap((warm) =>
              either.map((check): World => ({
                runs: [
                  ...(others ? [OTHERS] : []),
                  ...(live ? [LIVE] : []),
                  ...ofLine,
                  ...(plain ? [PLAIN] : []),
                  ...(gpu ? [GPU] : []),
                ],
                boxes: [
                  ...(live ? [LIVE_BOX] : []),
                  ...(ofLine.length === 0 ? [] : [WARM_READY]),
                  ...(requested ? [REQUESTED_BOX] : []),
                  ...(warm ? [WARM_REQUESTED] : []),
                ],
                check,
              })),
            ),
          ),
        ),
      ),
    ),
  ),
);

const RIVALS: Readonly<Record<Host, Host>> = {
  Ada: 'Bob',
  Bob: 'Ada',
  Dan: 'Ada',
};

const histories = WORLDS.flatMap((world) =>
  (['Ada', 'Bob', 'Dan'] as const).flatMap((host) =>
    FAULTS.map((fault): History => ({ ...world, host, fault })),
  ),
);

// ---- What the rules say ----

const MANY = 8;

const expectedOf = ({ runs, boxes, check, host, fault }: History) => {
  const state = new Map(runs.map((each) => [each.name, 'queued']));
  const sandboxes = new Map(
    boxes.map((each) => [
      each.id,
      [each.state, each.on].filter((part) => part !== null).join(' '),
    ]),
  );
  const handedBack: string[] = [];
  // Nobody takes these: a run whose hooks did not answer, for five seconds, and a first run that a ready warm sandbox may take, for a minute.
  const waits = new Set<string>();
  let checkIs = check ? 'waits' : 'none';
  let isToFail = fault;
  let rival = 'none';

  const isWaiting = (each: RunToDo, by: Host): boolean =>
    state.get(each.name) === 'queued' &&
    !waits.has(each.name) &&
    (each.workspace ?? 'ws_1') === HOSTS[by].workspace &&
    (each.gpu !== true || by !== 'Bob');
  const fails = (kind: Fault): boolean => {
    const does = isToFail === kind;

    isToFail = does ? 'nothing' : isToFail;

    return does;
  };

  // What the host hears, or null where the run is not for it and it looks further.
  const begins = (
    run: RunToDo,
    by: Host,
    sandbox: string,
    asked: (host: Host) => string,
  ): string | null => {
    if (fails('another host asks at once')) {
      rival = asked(RIVALS[by]);

      if (!isWaiting(run, by)) {
        return null;
      }
    }
    if (fails('the hooks refuse the run')) {
      state.set(run.name, 'failed');

      return 'refused';
    }
    if (fails('the hooks do not answer')) {
      waits.add(run.name);

      return 'nothing';
    }
    const isBroken =
      fails('the runner is spent') || fails('the sandboxes fail');

    if (isBroken || fails('the sandbox is lost')) {
      handedBack.push(`${run.name} of ${run.workspace ?? 'ws_1'}, attempt 1`);

      return isBroken ? 'an error' : 'nothing';
    }
    state.set(run.name, `with ${by}`);
    sandboxes.set(sandbox, `busy ${by} ${run.name}`);

    return `works on ${run.name} in ${sandbox}`;
  };

  const asked = (by: Host): string => {
    const isOurs = HOSTS[by].workspace === 'ws_1';

    // Somebody waits for this sandbox, so it goes first, and with the run of its task if there is one.
    if (isOurs && sandboxes.get('sandbox_gpu') === 'requested') {
      const run = runs.find((each) => each.name === 'gpu');

      if (!run || by !== 'Bob') {
        const begun =
          run && isWaiting(run, by)
            ? begins(run, by, 'sandbox_gpu', asked)
            : null;

        if (begun !== null && begun !== 'refused') {
          return begun;
        }
        if (sandboxes.get('sandbox_gpu') === 'requested') {
          sandboxes.set('sandbox_gpu', `started ${by}`);

          return 'starts sandbox_gpu';
        }
      }
    }
    if (isOurs && by !== 'Bob' && checkIs === 'waits') {
      if (fails('the runner is spent')) {
        return 'an error';
      }
      checkIs = by;

      return 'works on the check';
    }
    // A run whose task has a live sandbox is for the host of that one alone.
    const hasSandbox = (each: RunToDo): boolean =>
      each.name === 'live' ||
      (each.name === 'gpu' &&
        !['requested', undefined].includes(sandboxes.get('sandbox_gpu')));

    for (const run of runs.filter(
      (each) => isWaiting(each, by) && !hasSandbox(each),
    )) {
      const begun = begins(run, by, `sandbox of ${run.name}`, asked);

      if (begun === 'refused') {
        break;
      }
      if (begun !== null) {
        return begun;
      }
    }
    if (
      isOurs &&
      by !== 'Bob' &&
      sandboxes.get('warm_requested') === 'requested'
    ) {
      sandboxes.set('warm_requested', `started ${by}`);

      return 'starts warm_requested';
    }

    return 'nothing';
  };

  // Its files are not stored yet, so a warm sandbox saves it the setup.
  const oldest = runs.find((each) => each === FIRST || each === SECOND);

  if (oldest) {
    waits.add(oldest.name);
  }
  const said = asked(host);

  isToFail = 'nothing';
  waits.clear();

  const later = (['Ada', 'Dan'] as const).map((by) => {
    const heard: string[] = [];

    while (heard.length < MANY && heard[heard.length - 1] !== 'nothing') {
      heard.push(asked(by));
    }

    return heard;
  });

  return {
    said,
    rival,
    later,
    runs: Object.fromEntries(state),
    boxes: Object.fromEntries(sandboxes),
    check: checkIs,
    handedBack,
    idle: [],
  };
};

const worldText = ({ runs, boxes, check }: World): string =>
  [
    ...runs.map(
      (each) => `${each.name}${each.archived === true ? ' (archived)' : ''}`,
    ),
    ...boxes.map((each) => each.id),
    ...(check ? ['a check'] : []),
  ].join(', ');

oracleProperty({
  id: 'runs-host-claims',
  law: {
    statement:
      'Whatever waits in a workspace goes to one of its hosts, once, and only to one that can do it. First the sandboxes that people asked for, with the run of their task; then checks; then the oldest run; then warm sandboxes. No host gets a run whose task has a live sandbox elsewhere, nor for a minute the first run of a line that has a ready warm sandbox. If anything goes wrong on the way, what the host had taken waits again, its secrets are handed back, its runner is let go, and the next host gets it. Only a run that its hooks refuse is over.',
    authority:
      "claims-taken.service.ts: 'no other runner claims the run while the secrets are still sealed to this one'. claim-host-work.handler.spec.ts names each case. sandboxes.port.ts: 'Null while another run works in the open sandbox of its key: it waits for that one.' The order of the four kinds is the code's own.",
    limits:
      'Hosts that ask for work without a sandbox; those that ask from one are in runs-sandbox-claims. Each failure happens once, at the first claim, and two hosts meet only where one saves its first run. Priorities, harnesses, reservations and holds are in runs-queue-order and in the oracles of the holds. Which pool has room is in the runner-slot oracles. The sandboxes are a stand-in; sandbox-for-run holds the real ones. A host that waits for work to come is in runs-long-polls. That Spotlight looks a second time, under the lock, before it hands out a run whose requester may have one at a time is in runner-claim.e2e-spec.ts.',
  },
  owns: [
    'src/contexts/runs/application/commands/handlers/claim-host-work.handler.ts#ClaimHostWorkHandler',
    'src/contexts/runs/application/services/run-claims.service.ts#RunClaims.next',
    'src/contexts/runs/application/services/claims-taken.service.ts#ClaimsTaken',
    'src/contexts/runs/application/services/claim-gate.service.ts#ClaimGate',
    'src/contexts/runs/domain/services/claim-order.ts#ClaimOrder',
  ],
  histories,
  label: (history) =>
    `${history.host} asks, and ${history.fault} goes wrong, with ${worldText(history)}`,
  model: expectedOf,
  driver: noting(async (history: History, observe) => {
    const work = workWaiting(history);
    const said = await work.asks(
      { host: history.host },
      { fault: history.fault, rival: { host: RIVALS[history.host] } },
    );
    const later: string[][] = [];

    work.pass(61);

    for (const host of ['Ada', 'Dan'] as const) {
      const heard: string[] = [];

      while (heard.length < MANY && heard[heard.length - 1] !== 'nothing') {
        heard.push(
          await work.asks({ host }, { fault: 'nothing', rival: { host } }),
        );
      }
      later.push(heard);
    }

    observe('outcome', {
      said,
      rival: work.rival(),
      later,
      runs: work.runs(),
      boxes: work.boxes(),
      check: work.check(),
      handedBack: work.handedBack,
      idle: work.idle(),
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'outcome',
      'each goes to one host that can do it',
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
      law: 'each goes to one host that can do it',
      history: { enumerated: 0 },
      corrupt: saying('outcome', null),
    },
  ],
});

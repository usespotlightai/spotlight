// When the hooks before a pull request hear of a later push to its branch, and when the branch takes no push at all.
//
//   a push adds a file; the same push comes again          // → the hook is asked once, and its answer counts twice
//   the hook fails; the same push comes again              // → the hook is asked twice
//   an opening begins; another is denied; a push comes     // → the push is held, as the first opening goes on
import type { PullRequestPort } from '@github/application/ports/pull-request.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import type { LifecycleHooksPort } from '@work/application/ports/lifecycle-hooks.port';
import type {
  TaskViewDto,
  TaskViewsPort,
} from '@work/application/ports/task-views.port';
import {
  API,
  laterPushes,
  pushOf,
} from '@work/application/services/later-push-hook.fake-spec';
import {
  type OpeningOver,
  PullRequestOpeningHook,
} from '@work/application/services/pull-request-opening-hook';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import { PullRequestHookDeniedError } from '@work/domain/exceptions/pull-request-hook-denied.error';
import { Branch } from '@work/domain/value-objects/branch.vo';
import { FilesOfPush } from '@work/domain/value-objects/files-of-push.vo';

import { noting, saying, seen, upToFourSteps } from './histories';

const HELD_MS = 5 * 60_000;
const KEPT_MS = 10 * 60_000;

// What the runner says of the files of the push. It is always the same push.
const PUSHES = {
  'pushes a new file': { files: ['db/1.sql'], adds: true, complete: true },
  'pushes no new file': { files: ['src/a.ts'], adds: false, complete: true },
  'pushes, not all files read': { files: [], adds: false, complete: false },
  'pushes without a list': null,
} as const;

type Push = keyof typeof PUSHES;

const WAITS = {
  'waits a millisecond': 1,
  'waits almost five minutes': HELD_MS - 1,
  'waits five minutes': HELD_MS,
} as const;

type Wait = keyof typeof WAITS;

const isPush = (step: string): step is Push => step in PUSHES;
const isWait = (step: string): step is Wait => step in WAITS;

type Step =
  | Push
  | Wait
  | 'the hook is changed'
  | 'the hook is deleted'
  | 'the hook allows from now on'
  | 'an opening begins'
  | 'the opening ends'
  | 'another opening is denied';

const STEPS: readonly Step[] = [
  ...Object.keys(PUSHES).filter(isPush),
  ...Object.keys(WAITS).filter(isWait),
  'the hook is changed',
  'the hook is deleted',
  'the hook allows from now on',
  'an opening begins',
  'the opening ends',
  'another opening is denied',
];

type Behaviour = 'allows' | 'denies' | 'fails';

type Outcome = 'goes on' | 'blocked' | 'held';

interface Said {
  readonly outcome: Outcome;
  readonly asked: 'nobody' | 'with all files' | 'with files missing';
}

interface Answer {
  readonly outcome: 'goes on' | 'blocked';
  // It came from a failure, so it is for one push only.
  readonly isOnce: boolean;
  readonly age: number;
}

interface Modelled {
  readonly behaviour: Behaviour;
  readonly isListening: boolean;
  // How long ago the opening began that holds pushes.
  readonly opening: number | null;
  readonly answer: Answer | null;
}

interface Stepped {
  readonly after: Modelled;
  readonly said: Said | null;
}

const pushed = (state: Modelled, push: Push): Stepped => {
  const isHeld = state.opening !== null && state.opening < HELD_MS;
  const outcomeOf = (outcome: Outcome): Outcome => (isHeld ? 'held' : outcome);

  if (!state.isListening) {
    return {
      after: state,
      said: { outcome: outcomeOf('goes on'), asked: 'nobody' },
    };
  }

  const answer =
    state.answer !== null && state.answer.age < KEPT_MS ? state.answer : null;

  if (answer && !answer.isOnce) {
    return {
      after: state,
      said: { outcome: outcomeOf(answer.outcome), asked: 'nobody' },
    };
  }

  if (push === 'pushes no new file') {
    return {
      after: {
        ...state,
        answer: { outcome: 'goes on', isOnce: false, age: 0 },
      },
      said: { outcome: outcomeOf('goes on'), asked: 'nobody' },
    };
  }

  const outcome = state.behaviour === 'allows' ? 'goes on' : 'blocked';

  if (push === 'pushes without a list') {
    // Nobody is asked about a push that is held, and one that waited takes the answer that waits for it.
    return isHeld
      ? { after: state, said: { outcome: 'held', asked: 'nobody' } }
      : answer
        ? {
            after: { ...state, answer: null },
            said: { outcome: answer.outcome, asked: 'nobody' },
          }
        : { after: state, said: { outcome, asked: 'with files missing' } };
  }

  const isOnce = state.behaviour === 'fails';

  return {
    after: {
      ...state,
      answer: isOnce && !isHeld ? null : { outcome, isOnce, age: 0 },
    },
    said: {
      outcome: outcomeOf(outcome),
      asked:
        push === 'pushes a new file' ? 'with all files' : 'with files missing',
    },
  };
};

const stepped = (state: Modelled, step: Step): Stepped => {
  if (isPush(step)) {
    return pushed(state, step);
  }

  if (isWait(step)) {
    const ms = WAITS[step];

    return {
      after: {
        ...state,
        opening: state.opening === null ? null : state.opening + ms,
        answer: state.answer && {
          ...state.answer,
          age: state.answer.age + ms,
        },
      },
      said: null,
    };
  }

  const after = (changed: Partial<Modelled>): Stepped => ({
    after: { ...state, ...changed },
    said: null,
  });

  switch (step) {
    case 'the hook is changed':
      return after({ isListening: true, answer: null });
    case 'the hook is deleted':
      return after({ isListening: false, answer: null });
    case 'the hook allows from now on':
      return after({ behaviour: 'allows' });
    case 'an opening begins':
      return state.opening === null && state.isListening
        ? after({ opening: 0 })
        : after({});
    case 'the opening ends':
      return after({ opening: null });
    case 'another opening is denied':
      return after({});
  }
};

interface History {
  readonly behaviour: Behaviour;
  readonly steps: readonly Step[];
}

const begun = (behaviour: Behaviour): Modelled => ({
  behaviour,
  isListening: true,
  opening: null,
  answer: null,
});

const HISTORIES: readonly History[] = (
  ['allows', 'denies', 'fails'] as const
).flatMap((behaviour) =>
  upToFourSteps(
    STEPS,
    begun(behaviour),
    (state, step) => stepped(state, step).after,
  )
    .filter((steps) => steps.some(isPush))
    .map((steps) => ({ behaviour, steps })),
);

const expectedOf = ({ behaviour, steps }: History): readonly Said[] => {
  const said: Said[] = [];
  let state = begun(behaviour);

  for (const step of steps) {
    const next = stepped(state, step);
    state = next.after;
    said.push(...(next.said ? [next.said] : []));
  }

  return said;
};

const BRANCH = 'fix/queue';
const PUSH = pushOf(BRANCH);
const REF = `refs/heads/${BRANCH}`;

const outcomeOf = (refusal: string | null): Outcome => {
  if (refusal === null) {
    return 'goes on';
  }

  return refusal.includes('being opened') ? 'held' : 'blocked';
};

class World {
  readonly said: Said[] = [];

  readonly #later = laterPushes();

  readonly #openings: PullRequestOpeningHook;

  #isDenied = false;

  #over: OpeningOver | null = null;

  #ids = 0;

  // The hook is at version 1 before anything happens.
  #version = 1;

  constructor(behaviour: Behaviour) {
    const { state } = this.#later;

    state.says = () => ({
      denial: behaviour === 'allows' ? null : 'No.',
      afterFailure: behaviour === 'fails',
    });
    this.#openings = new PullRequestOpeningHook(
      partial<TaskViewsPort>({
        of: async () => partial<TaskViewDto>({ teamId: 'team_1' }),
      }),
      partial<LifecycleHooksPort>({
        listens: async () => state.hooks !== null,
        before: async () =>
          this.#isDenied
            ? { kind: 'denied', reason: 'No.' }
            : { kind: 'allowed' },
      }),
      partial<PullRequestPort>({
        changedOn: async () => ({ paths: ['src/a.ts'], complete: true }),
      }),
      this.#later.openings,
      { generate: () => `id_${++this.#ids}` },
      { now: () => state.now, sleep: async () => {} },
      {
        debug: () => {},
        info: () => {},
        warn: () => {},
        error: () => {},
      },
    );
  }

  async take(step: Step): Promise<void> {
    const { state } = this.#later;

    if (isPush(step)) {
      this.said.push(await this.#push(step));
      return;
    }

    if (isWait(step)) {
      state.now = new Date(state.now.getTime() + WAITS[step]);
      return;
    }

    switch (step) {
      case 'the hook is changed':
        state.hooks = `hook_1@${++this.#version}`;
        break;
      case 'the hook is deleted':
        state.hooks = null;
        break;
      case 'the hook allows from now on':
        state.says = () => ({ denial: null, afterFailure: false });
        break;
      case 'an opening begins':
        this.#over ??= state.hooks === null ? null : await this.#open();
        break;
      case 'the opening ends':
        await this.#over?.();
        this.#over = null;
        break;
      case 'another opening is denied':
        this.#isDenied = true;
        await this.#open().catch((error: unknown) => {
          if (!(error instanceof PullRequestHookDeniedError)) {
            throw error;
          }
        });
        this.#isDenied = false;
    }
  }

  #open(): Promise<OpeningOver> {
    return this.#openings.allows({
      task: partial<Task>({
        id: TaskId.of('task_1'),
        workspaceId: PUSH.workspaceId,
        branch: Branch.of(BRANCH),
        base: null,
      }),
      runId: null,
      repository: API,
      title: 'Fix the queue',
    });
  }

  // As a runner does it: it asks what is wanted, sends its list, and pushes.
  async #push(push: Push): Promise<Said> {
    const { hook, asked } = this.#later;
    const before = asked.length;
    const listed = PUSHES[push];

    if ((await hook.wanted(PUSH)).length > 0 && listed) {
      await hook.told(PUSH, new Map([[REF, FilesOfPush.listed(listed)]]));
    }

    const outcome = outcomeOf(await hook.refusal(PUSH));
    const now = asked.slice(before);

    if (now.length > 1) {
      throw new Error('one push asked twice');
    }

    return {
      outcome,
      asked:
        now.length === 0
          ? 'nobody'
          : now.every((each) => each.changedComplete)
            ? 'with all files'
            : 'with files missing',
    };
  }
}

oracleProperty({
  id: 'pushes-onto-open-pull-requests',
  law: {
    statement:
      'A push to a branch with an open pull request asks the hooks of the team when it adds a file, when not all of its files could be read, and when the runner sent no list. It asks nobody when it adds no file, or when no hook listens. What a hook said counts for ten minutes for the same push, and no longer once a hook was changed or deleted. What came of a failure counts only for the push that waits for it, and what was asked without a list for no other push. While a pull request is being opened from the branch, the push is held: until that opening ends, whatever becomes of another one, and for five minutes at most.',
    authority:
      "hook-resource.response.dto.ts, on 'on'. later-push-hook.spec.ts. pull-request-being-opened.vo.spec.ts: 'holds pushes for five minutes at most, longer than an opening takes unless GitHub is failing'.",
    limits:
      'One task with one branch and one pull request, one push that comes again, and hooks that answer at once. The answers and the openings are kept in memory here; hooks-on-later-pushes.e2e-spec.ts has the tables. How the runner finds out what a push adds is tested with the runner.',
  },
  owns: [
    'src/contexts/work/application/services/later-push-hook.ts#LaterPushHook.wanted',
    'src/contexts/work/application/services/later-push-hook.ts#LaterPushHook.told',
    'src/contexts/work/application/services/later-push-hook.ts#LaterPushHook.refusal',
    'src/contexts/work/domain/value-objects/files-of-push.vo.ts#FilesOfPush.asksHooks',
    'src/contexts/work/domain/value-objects/push-answer.vo.ts#PushAnswer.countsFor',
    'src/contexts/work/domain/value-objects/pull-request-being-opened.vo.ts#PullRequestBeingOpened.holdsPushesAt',
  ],
  histories: [...HISTORIES],
  label: ({ behaviour, steps }) => `the hook ${behaviour}: ${steps.join('; ')}`,
  resolve: (history: History) => history,
  model: expectedOf,
  driver: noting(async ({ behaviour, steps }, observe) => {
    const world = new World(behaviour);

    for (const step of steps) {
      await world.take(step);
    }

    observe('said', world.said);
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'said',
      'each push asks whom it has to, and goes on, is blocked or is held as they say',
      seen(observations, 'said'),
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
      name: 'a push asks nobody',
      law: 'each push asks whom it has to, and goes on, is blocked or is held as they say',
      history: { enumerated: 0 },
      corrupt: saying('said', [{ outcome: 'goes on', asked: 'nobody' }]),
    },
  ],
});

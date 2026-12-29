import type { PullRequestPort } from '@github/application/ports/pull-request.port';
// The steps of one hook firing: a request, a request that waits for a host of the team's network, and a call of a tool that writes, while workers die, services refuse or do not answer, and people change the hook.
//
//   worked; n is put first; b answered; 3 s pass; worked   // → b is not sent again, and n and c follow
//   turned around; worked; ...                              // → c, then b, then a
//   worked, dies after it; 11 min pass; worked              // → a is sent again, as nobody stored that it was
import { causationInMemory } from '@integrations/application/ports/causation.fake-spec';
import type { DefinedIntegrationsPort } from '@integrations/application/ports/defined-integrations.port';
import type { HookFiringHistoryPort } from '@integrations/application/ports/hook-firing-history.port';
import type {
  HookRequest,
  HookRequestsPort,
} from '@integrations/application/ports/hook-requests.port';
import type {
  HookRuntimePort,
  ListeningHook,
  StepResult,
  WrittenStep,
} from '@integrations/application/ports/hook-runtime.port';
import type { HookTaskNotesPort } from '@integrations/application/ports/hook-task-notes.port';
import type {
  CallAttempt,
  CallAuth,
  IntegrationRuntimePort,
  ResolvedTool,
} from '@integrations/application/ports/integration-runtime.port';
import type { TasksForHooksPort } from '@integrations/application/ports/tasks-for-hooks.port';
import type { CallAuthResolver } from '@integrations/application/services/call-auth-resolver.service';
import type { HookCallbackTokens } from '@integrations/application/services/hook-callback-tokens.service';
import {
  EVENT,
  hookNamed,
  logger,
  NOW,
  stateOf,
  TASK,
} from '@integrations/application/services/hook-firings.fake-spec';
import { HookSteps } from '@integrations/application/services/hook-steps.service';
import type { UnmeteredCalls } from '@integrations/application/services/unmetered-calls.service';
import { WorkHookFirings } from '@integrations/application/services/work-hook-firings.service';
import { HookFiring } from '@integrations/domain/aggregates/hook-firing.aggregate';
import { HookFiringVersionConflictError } from '@integrations/domain/exceptions/hook-firing-version-conflict.error';
import type { HookFiringRepository } from '@integrations/domain/repositories/hook-firing.repository';
import { ActsAs } from '@integrations/domain/value-objects/acts-as.vo';
import { CausalChain } from '@integrations/domain/value-objects/causal-chain.vo';
import { HookFailure } from '@integrations/domain/value-objects/hook-failure.vo';
import { HookFiringId } from '@integrations/domain/value-objects/hook-firing-id.vo';
import { HookOccurrenceKey } from '@integrations/domain/value-objects/hook-occurrence-key.vo';
import { HookStepName } from '@integrations/domain/value-objects/hook-step-name.vo';
import type { HookStepOutcome } from '@integrations/domain/value-objects/hook-step-outcome.vo';
import { Hook } from '@integrations/domain/value-objects/hook.vo';
import { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import { Integration } from '@integrations/domain/value-objects/integration.vo';
import { ProvidedTool } from '@integrations/domain/value-objects/provided-tool.vo';
import { ToolBacking } from '@integrations/domain/value-objects/tool-backing.vo';
import { ToolName } from '@integrations/domain/value-objects/tool-name.vo';
import { InMemoryEffects } from '@shared-kernel/application/ports/effects.fake-spec';
import { telemetryInMemory } from '@shared-kernel/application/ports/telemetry.fake-spec';
import { entriesApart } from '@shared-kernel/application/services/entries-apart.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

// a and n are requests that Spotlight sends itself, b goes through a host of the team, c calls a tool that writes.
type Name = 'n' | 'a' | 'b' | 'c';

// What comes to the first request or call that this worker makes, b aside.
type Trouble = 'refused' | 'no answer' | 'dies at it' | 'dies after it';

const TROUBLES: Partial<Record<Step, Trouble>> = {
  'worked, refused': 'refused',
  'worked, no answer': 'no answer',
  'worked, dies at it': 'dies at it',
  'worked, dies after it': 'dies after it',
};

const STEPS = [
  'worked',
  'worked, refused',
  'worked, no answer',
  'worked, dies at it',
  'worked, dies after it',
  'b answered',
  'b answered with an error',
  '3 s pass',
  '11 min pass',
  'n is put first',
  'n is put first and b reads it',
  'b is taken out',
  'turned around',
  'deleted',
] as const;

type Step = (typeof STEPS)[number];

const PASSES: Partial<Record<Step, number>> = {
  '3 s pass': 3_000,
  '11 min pass': 11 * 60_000,
};

const ROUND = ['11 min pass', 'worked', 'b answered'] as const;

// Long enough for each firing to end.
const TO_ITS_END: readonly Step[] = [
  ...ROUND,
  ...ROUND,
  ...ROUND,
  ...ROUND,
  '11 min pass',
  'worked',
];

type Status = 'pending' | 'working' | 'done' | 'failed' | 'skipped';

interface Seen {
  // What went out, in order.
  readonly out: string;
  readonly status: Status;
}

const changed = (text: readonly Name[], step: Step): readonly Name[] => {
  if (step.startsWith('n is put first')) {
    return text.includes('n') ? text : ['n', ...text];
  }

  if (step === 'b is taken out') {
    return text.filter((each) => each !== 'b');
  }

  return step === 'turned around' ? [...text].reverse() : text;
};

const LEASE_MS = 10 * 60_000;
const HOST_WITHIN_MS = 2 * 60_000;
const TRIES = 8;

interface Asked {
  readonly until: number;
  answer: 'good' | 'error' | null;
}

type Went = 'goes on' | 'stops';

class Rule {
  now = 0;
  text: readonly Name[] = ['a', 'b', 'c'];
  // The text of b names the output of n.
  reads = false;
  deleted = false;
  status: Status = 'pending';
  out = '';
  // The request of b that went out last, also where its worker died.
  asked: Asked | null = null;

  #from = 0;
  #tries = 0;
  #calledC: 'no' | 'started' | 'answered' = 'no';
  #waiting: Asked | null = null;
  readonly #done = new Set<Name>();

  worked(trouble: Trouble | null): void {
    const claimable =
      (this.status === 'pending' && this.#from <= this.now) ||
      (this.status === 'working' && this.#from < this.now - LEASE_MS);

    if (!claimable) {
      return;
    }

    this.status = this.deleted ? 'skipped' : 'working';
    this.#from = this.now;

    let left = trouble;
    let went: Went = this.deleted ? 'stops' : 'goes on';

    while (went === 'goes on') {
      const next = this.#next();

      if (!next) {
        this.status = 'done';
        return;
      }

      const before = this.out;
      went = this.#takes(next, left);
      left = this.out === before ? left : null;

      // A step that is out of the hook when another one is done is forgotten.
      if (!this.text.includes('b')) {
        this.#waiting = null;
      }
    }
  }

  // What is on its way is waited for first, wherever its step is now.
  #next(): Name | undefined {
    return this.#waiting && this.text.includes('b')
      ? 'b'
      : this.text.find((each) => !this.#done.has(each));
  }

  #takes(name: Name, trouble: Trouble | null): Went {
    if (name === 'c') {
      return this.#calls(trouble);
    }

    if (name !== 'b') {
      return this.#sends(name, trouble);
    }

    return this.#waiting
      ? this.#answered(this.#waiting)
      : this.#asks(trouble === 'dies at it' || trouble === 'dies after it');
  }

  #again(): 'stops' {
    this.#tries += 1;
    this.status = this.#tries >= TRIES ? 'failed' : 'pending';
    this.#from = this.now + 1_000 * 2 ** this.#tries;
    return 'stops';
  }

  #waits(): 'stops' {
    this.status = 'pending';
    this.#from = this.now + 2_000;
    return 'stops';
  }

  #taken(name: Name): 'goes on' {
    this.#done.add(name);
    return 'goes on';
  }

  #answered({ until, answer }: Asked): Went {
    if (answer === null && until > this.now) {
      return this.#waits();
    }

    this.#waiting = null;
    return answer === 'good' ? this.#taken('b') : this.#again();
  }

  #asks(dies: boolean): 'stops' {
    const before = this.text.slice(0, this.text.indexOf('b'));

    // What n answered can be read only after n.
    if (this.reads && !(before.includes('n') && this.#done.has('n'))) {
      this.status = 'failed';
      return 'stops';
    }

    this.out += 'b';
    this.asked = { until: this.now + HOST_WITHIN_MS, answer: null };

    if (dies) {
      return 'stops';
    }

    this.#waiting = this.asked;
    return this.#waits();
  }

  #sends(name: 'n' | 'a', trouble: Trouble | null): Went {
    this.out += name;

    if (trouble === 'dies at it' || trouble === 'dies after it') {
      return 'stops';
    }

    return trouble ? this.#again() : this.#taken(name);
  }

  #calls(trouble: Trouble | null): Went {
    if (this.#calledC === 'answered') {
      return this.#taken('c');
    }

    if (this.#calledC === 'started') {
      this.status = 'failed';
      return 'stops';
    }

    this.out += 'c';

    if (trouble === 'refused') {
      return this.#again();
    }

    this.#calledC =
      trouble === 'no answer' || trouble === 'dies at it'
        ? 'started'
        : 'answered';

    if (trouble === 'no answer') {
      return this.#again();
    }

    return trouble ? 'stops' : this.#taken('c');
  }
}

const byRule = (steps: readonly Step[]): readonly Seen[] => {
  const rule = new Rule();

  return steps.map((step) => {
    rule.now += PASSES[step] ?? 0;
    rule.text = changed(rule.text, step);
    rule.reads ||= step === 'n is put first and b reads it';

    if (step === 'deleted') {
      rule.deleted = true;
    } else if (step === 'b answered' || step === 'b answered with an error') {
      if (rule.asked) {
        rule.asked.answer ??= step === 'b answered' ? 'good' : 'error';
      }
    } else if (step.startsWith('worked')) {
      rule.worked(TROUBLES[step] ?? null);
    }

    return { out: rule.out, status: rule.status };
  });
};

const TOOL = ToolName.of('slack.post-message');
const HOOK = hookNamed('audit', ['a']);
const WRITTEN = present(HOOK.written);
const ELSEWHERE = RunnerPlacement.anywhere();
const URL_OF_A_HOST = new URL('https://audit.example.com/');

const hookOf = (text: readonly Name[]): ListeningHook => ({
  ...HOOK,
  written: Hook.of({
    when: null,
    key: HOOK.key,
    event: WRITTEN.event,
    match: WRITTEN.match,
    steps: text.map((each) =>
      each === 'c'
        ? { name: HookStepName.of(each), kind: 'call' as const, tool: TOOL }
        : {
            name: HookStepName.of(each),
            kind: 'request' as const,
            url: URL_OF_A_HOST,
            headers: [],
            fromNetwork: each === 'b',
            placement: ELSEWHERE,
          },
    ),
    signing: 'hmac',
    failure: 'continue',
    timeoutSeconds: 10,
    briefs: false,
  }),
});

const writtenAs = (
  name: HookStepName,
  reads: boolean,
  earlier: readonly HookStepOutcome[],
): WrittenStep => {
  if (
    name.value === 'b' &&
    reads &&
    !earlier.some((each) => each.name.value === 'n')
  ) {
    return {
      kind: 'unwritable',
      name,
      failure: HookFailure.unwritable('No such key: n'),
    };
  }

  return name.value === 'c'
    ? { kind: 'call', name, tool: TOOL, with: {} }
    : {
        kind: 'request',
        name,
        url: URL_OF_A_HOST,
        headers: {},
        body: '{}',
        fromNetwork: name.value === 'b',
        placement: ELSEWHERE,
        signing: { kind: 'hmac' },
      };
};

const never = <T,>(): Promise<T> => new Promise(() => {});

const failedAs = (
  name: HookStepName,
  code: 'throttled' | 'unreachable' | 'server-error',
): StepResult => ({
  outcome: { name, status: 'failed', code, reason: code, output: null },
  denyReason: null,
  trace: null,
});

const doneAs = (name: HookStepName): StepResult => ({
  outcome: { name, status: 'done', output: null },
  denyReason: null,
  trace: null,
});

class Spotlight {
  text: readonly Name[] = ['a', 'b', 'c'];
  reads = false;
  deleted = false;
  now = NOW.getTime();
  out = '';

  readonly #effects = new InMemoryEffects(() => new Date(this.now));

  readonly #asked: { answer: 'good' | 'error' | null }[] = [];

  #firing = HookFiring.rehydrate({
    ...stateOf(
      HookFiring.fire({
        id: HookFiringId.of('firing_1'),
        hookId: HOOK.id,
        workspaceId: WorkspaceId.of('workspace_1'),
        teamId: TeamId.of('team_1'),
        taskId: TaskId.of('task_1'),
        run: null,
        stationKey: StationKey.of('implementation'),
        on: 'tool.used',
        occurrence: HookOccurrenceKey.of('occurrence_1'),
        firedAt: NOW,
        event: EVENT,
        matched: true,
        cause: CausalChain.none(),
        link: { kind: 'hook', key: 'hook:audit', description: 'the hook' },
      }),
    ),
    version: 1,
  });

  get status(): string {
    return this.#firing.progress.kind;
  }

  answered(answer: 'good' | 'error'): void {
    for (const last of this.#asked.slice(-1)) {
      last.answer ??= answer;
    }
  }

  // One server that works what is due, until it is through or dies.
  async worked(trouble: Trouble | null): Promise<void> {
    let left = trouble;
    let died = (): void => {};
    const dies = new Promise<void>((resolve) => {
      died = resolve;
    });
    let dead = false;
    const dying = <T,>(): Promise<T> => {
      dead = true;
      died();
      return never<T>();
    };
    const goesOut = (name: string): Trouble | null => {
      const now = left;

      this.out += name;
      left = null;
      return now;
    };
    let diesAtSave = false;
    const clock = { now: () => new Date(this.now), sleep: async () => {} };
    const firings = partial<HookFiringRepository>({
      withId: async () => this.#firing,
      claimCandidates: async () => [
        { id: this.#firing.id, workspaceId: this.#firing.workspaceId },
      ],
      save: async (firing) => {
        if (diesAtSave) {
          return dying();
        }

        if (dead || firing.version !== this.#firing.version) {
          throw new HookFiringVersionConflictError(firing.id.value);
        }

        this.#firing = HookFiring.rehydrate({
          ...stateOf(firing),
          version: firing.version + 1,
        });
      },
    });
    const requests = partial<HookRequestsPort>({
      sent: async ({ step, fromNetwork }: HookRequest) => {
        const comes = goesOut(step.value);

        if (fromNetwork) {
          this.#asked.push({ answer: null });

          return comes?.startsWith('dies')
            ? dying()
            : {
                outcome: {
                  name: step,
                  status: 'waiting',
                  call: String(this.#asked.length - 1),
                  until: new Date(this.now + HOST_WITHIN_MS),
                },
                denyReason: null,
                trace: null,
              };
        }

        if (comes === 'dies at it') {
          return dying();
        }

        diesAtSave = comes === 'dies after it';

        return comes === 'refused'
          ? failedAs(step, 'throttled')
          : comes === 'no answer'
            ? failedAs(step, 'unreachable')
            : doneAs(step);
      },
      resumed: async ({ step }, { call }) => {
        const answer = this.#asked[Number(call)]?.answer;

        return answer
          ? answer === 'good'
            ? doneAs(step)
            : failedAs(step, 'server-error')
          : null;
      },
      unanswered: ({ step }) => failedAs(step, 'unreachable'),
    });
    const attempt = async (): Promise<CallAttempt> => {
      const comes = goesOut('c');

      if (comes === 'dies at it') {
        return dying();
      }

      diesAtSave = comes === 'dies after it';

      return comes === 'refused'
        ? {
            kind: 'failed',
            fact: {
              kind: 'upstream',
              status: 429,
              transient: true,
              reason: 'too many',
            },
            usage: null,
          }
        : comes === 'no answer'
          ? { kind: 'timed-out', late: Promise.resolve(null) }
          : { kind: 'answered', output: null, usage: null };
    };
    const runtime = partial<HookRuntimePort>({
      hook: async () => (this.deleted ? null : hookOf(this.text)),
      written: (_hook, step, _instance, earlier) =>
        writtenAs(step, this.reads, earlier),
    });
    const resolved = partial<ResolvedTool>({
      integration: Integration.of({
        key: IntegrationKey.of('slack'),
        apiSpecs: ['mcp'],
        connectsOver: null,
        actsAs: ActsAs.team(),
      }),
      provided: ProvidedTool.of({
        readOnly: false,
        integration: IntegrationKey.of('slack'),
        name: 'post-message',
        description: 'Post',
        inputs: [],
        backing: ToolBacking.action('post'),
        approval: null,
      }),
      injectedSecrets: [],
      defaultFor: () => undefined,
      attempt,
    });
    const tool = async () => resolved;
    const worker = new WorkHookFirings(
      runtime,
      new HookSteps(
        runtime,
        requests,
        partial<DefinedIntegrationsPort>({ ofTeam: async () => [] }),
        partial<IntegrationRuntimePort>({ tool, lookupTool: tool }),
        partial<CallAuthResolver>({ of: async () => partial<CallAuth>({}) }),
        partial<HookCallbackTokens>({ issued: async () => 'token' }),
        { record: async () => {} },
        { record: async () => 'journalled' },
        partial<UnmeteredCalls>({}),
        clock,
        logger(),
        this.#effects,
      ),
      firings,
      partial<HookFiringHistoryPort>({ recentRepeats: async () => 0 }),
      partial<TasksForHooksPort>({ of: async () => TASK }),
      partial<HookTaskNotesPort>({ movedOn: async () => false }),
      partial<PullRequestPort>({}),
      clock,
      causationInMemory(),
      logger(),
      telemetryInMemory(),
      entriesApart(() => new Date(this.now)).apart,
    );

    await Promise.race([worker.workOne(), dies]);
  }
}

const lived = async (steps: readonly Step[]): Promise<readonly object[]> => {
  const spotlight = new Spotlight();
  const all: object[] = [];

  for (const step of steps) {
    spotlight.now += PASSES[step] ?? 0;
    spotlight.text = changed(spotlight.text, step);
    spotlight.reads ||= step === 'n is put first and b reads it';

    if (step === 'deleted') {
      spotlight.deleted = true;
    } else if (step === 'b answered') {
      spotlight.answered('good');
    } else if (step === 'b answered with an error') {
      spotlight.answered('error');
    } else if (step.startsWith('worked')) {
      await spotlight.worked(TROUBLES[step] ?? null);
    }

    all.push({ out: spotlight.out, status: spotlight.status });
  }

  return all;
};

const lastOf = (all: unknown): unknown =>
  Array.isArray(all) ? all[all.length - 1] : null;

const BEGINNINGS: readonly (readonly Step[])[] = [
  [],
  ['worked'],
  ['worked, refused'],
  ['turned around'],
  ['worked', 'turned around'],
  ['worked', 'b answered', '3 s pass'],
];

oracleProperty({
  id: 'hook-firing-steps',
  law: {
    statement:
      'A firing takes the steps of its hook one after another, in the order they have in the hook when it takes them, and takes none that it has stored as done again, whatever becomes of the order. A step that waits for a host of the team is resumed first, wherever the hook has it now, also where its text now names the output of a step that has not run yet, and what it sent does not go out a second time. It goes out again only after an error, after two minutes without an answer, or where its worker died before it stored that it waits. A request is sent again after a refusal, no answer or the death of its worker. A tool that writes is called again only after it refused the call. If nobody learned how the call ended, the firing fails and does not call it again. A worker that dies holds the firing for ten minutes. Between two tries it waits two seconds, then twice as long each time. A step that has to go out, and names the output of a step that is not done before it, fails the firing. A firing whose hook is deleted takes no more steps. Every firing ends.',
    authority:
      "hook-firing.aggregate.spec.ts: 'takes the steps of its hook in order, never one done', 'takes a failed step again on its next attempt, and nothing after it', 'waits on one call at its last step, and resumes that call', 'is not claimed from a worker that still has the lease, only once its lease expires' and 'is retried later after a failure that allows a retry'; work-hook-firings.service.spec.ts: 'keeps steps done under their names when the hook changes between attempts', 'waits on a host without spending an attempt' and 'lets a firing of a deleted hook go'; hook-steps.service.spec.ts: 'answers a step taken again with what its call answered, and calls nothing', 'does not call again after a call that timed out, and says it may already have taken effect', 'calls again after the service refused the call' and 'gives up on a call no host answered by the time it waited until'. That a step which waits is resumed first after a change of the hook is the rule of this oracle.",
    limits:
      'One firing that matches, of a hook with up to four steps, of which only the text of b may name the output of another one, that of n. A step that was taken out does not come back, and no step becomes another kind of step or gets another address. Nothing loops, the task stays where it is, and one server at a time works. Up to three steps after each beginning, and then time enough and answers for the firing to end.',
  },
  owns: [
    'src/contexts/integrations/domain/aggregates/hook-firing.aggregate.ts#HookFiring.nextStepOf',
    'src/contexts/integrations/domain/aggregates/hook-firing.aggregate.ts#HookFiring.stepTaken',
    'src/contexts/integrations/domain/aggregates/hook-firing.aggregate.ts#HookFiring.claimed',
    'src/contexts/integrations/domain/aggregates/hook-firing.aggregate.ts#HookFiring.failedWith',
    'src/contexts/integrations/application/services/work-hook-firings.service.ts#WorkHookFirings.workOne',
    'src/contexts/integrations/application/services/hook-steps.service.ts#HookSteps.take',
  ],
  histories: [
    ...new Map(
      BEGINNINGS.flatMap((beginning) =>
        sequences(STEPS, 3).map((steps): readonly Step[] => [
          ...beginning,
          ...steps,
        ]),
      ).map((each) => [each.join('; '), each]),
    ).values(),
  ],
  label: (steps) => (steps.length === 0 ? 'nothing' : steps.join('; ')),
  model: (steps) => byRule([...steps, ...TO_ITS_END]),
  driver: noting(async (steps, observe) => {
    const all = await lived([...steps, ...TO_ITS_END]);

    observe('firing', all);
    observe('end', lastOf(all));
  }),
  check: (_steps, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'firing',
      'takes each step in its turn',
      seen(observations, 'firing'),
      expected,
    ) ??
    (/"status":"(done|failed|skipped)"/.test(
      JSON.stringify(seen(observations, 'end')),
    )
      ? pass
      : (differs('end', 'ends', seen(observations, 'end'), 'an end') ?? pass)),
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'nothing goes out',
      law: 'takes each step in its turn',
      history: { enumerated: 0 },
      corrupt: saying('firing', []),
    },
    {
      name: 'it still waits',
      law: 'ends',
      history: { enumerated: 0 },
      corrupt: saying('end', { out: 'ab', status: 'pending' }),
    },
  ],
});

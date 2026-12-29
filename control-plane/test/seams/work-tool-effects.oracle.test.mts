// What the calls of a tool that changes something do on the service, over one run, when Spotlight does not always learn how a call ended.
//
//   comments, answered; comments the same      // → sent once, answered the same
//   comments, no answer; comments the same     // → sent once, may have taken effect
//   comments, no answer; 9 minutes; the same   // → not sent: the first may still be running
//   comments, no answer; 11 minutes; the same  // → the tool looks up what happened first
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import type { ToolReconciliation } from '@work/application/ports/integration-tools.port';
import { UnknownOutcomes } from '@work/domain/services/unknown-outcomes';
import { ApprovalNeeded } from '@work/domain/value-objects/approval-needed.vo';
import type { ToolInputs } from '@work/domain/value-objects/tool-inputs.vo';

import { noting, saying, seen, sequences } from './histories';
import {
  COMMENT,
  commentTool,
  runWithTool,
  type Served,
  servedAs,
  TOOK_EFFECT,
  usedAs,
} from './tool-calls';

const START = Date.UTC(2026, 8, 12, 9);
const MINUTE_MS = 60_000;
const SERVED: readonly Served[] = [
  'answers',
  'refuses',
  'is silent, and did it',
  'is silent, and did nothing',
];

const PASSING = { '9 minutes pass': 9, '11 minutes pass': 11 } as const;

type Step =
  | {
      readonly kind: 'calls';
      readonly body: 'Fixed.' | 'Tested.';
      readonly served: Served;
    }
  // Asked for as "Fixed.", and approved as "Tested.".
  | { readonly kind: 'calls, changed by a person'; readonly served: Served }
  | { readonly kind: '9 minutes pass' }
  | { readonly kind: '11 minutes pass' }
  | { readonly kind: 'the runner is lost' }
  | { readonly kind: 'a person answers' }
  | { readonly kind: 'a person answers what it asked 11 minutes ago' };

const STEPS: readonly Step[] = [
  ...SERVED.map((served): Step => ({ kind: 'calls', body: 'Fixed.', served })),
  { kind: 'calls', body: 'Tested.', served: 'answers' },
  { kind: '9 minutes pass' },
  { kind: '11 minutes pass' },
  { kind: 'the runner is lost' },
  { kind: 'a person answers' },
  { kind: 'a person answers what it asked 11 minutes ago' },
];

// How long before the answer the run asked: only the calls from before that are cleared.
const ASKED_AGO = {
  'a person answers': 0,
  'a person answers what it asked 11 minutes ago': 11,
} as const;

const CHANGED: readonly Step[] = SERVED.map((served) => ({
  kind: 'calls, changed by a person',
  served,
}));

// What the tool can find out of an earlier call, and whether each of its calls has a key of its own.
const TOOLS = [
  'looks it up',
  'looks it up in vain',
  'cannot look it up',
  'cannot look it up, one key',
] as const;

interface History {
  readonly tool: (typeof TOOLS)[number];
  readonly steps: readonly Step[];
}

const HISTORIES: readonly History[] = TOOLS.flatMap((tool) =>
  [
    ...sequences(STEPS, 4),
    ...sequences([...STEPS, ...CHANGED], 3).filter((steps) =>
      steps.some((each) => each.kind === 'calls, changed by a person'),
    ),
  ].map((steps) => ({ tool, steps })),
);

interface Expected {
  readonly outcomes: readonly string[];
  readonly sent: readonly string[];
  // The uses that were recorded, each with its text.
  readonly recorded: readonly string[];
  // The minutes at which the calls began that the tool looked up.
  readonly lookedUp: readonly number[];
}

const bodyOf = (inputs: ToolInputs): string =>
  inputs.requiredText(COMMENT, 'body');

const did = (served: Served): boolean =>
  served === 'answers' || served === 'is silent, and did it';

oracleProperty({
  id: 'work-tool-effects',
  law: {
    statement:
      'A call that was answered is not sent again: the same call gets the same answer, and one with other inputs under the same key is refused with it. A call that the service refused may be sent again. A call that got no answer is not, as it may have taken effect, until the tool finds that it did not, or a person who answers the run clears it, if it began before the run asked. Both wait until such a call has ended, ten minutes after it began. A tool that finds that it took effect gives that as the answer from then on. A run that no longer holds its runner looks nothing up and sends nothing. A call that a person changed before approving it counts both as what the run asked for and as what was sent, unless one key stands for both. Each call that was sent is recorded once, and so is an effect that was found later.',
    authority:
      "use-tool.handler.spec.ts: 'happens once in a run: the same call again answers what the first one did', 'happens again for other inputs, where the inputs tell one effect from another', 'refuses other inputs under a key the tool already used, and tells what it answered', 'may happen again after the service answered with an error', 'never happens again after a call that got no answer, and says it may already have', 'does not look up a call that may still be running, and tells when it will', 'keeps the claim for a person who answers while the call may still run, and tells when Spotlight checks' and 'opens it once a person cleared the unknown outcome of the run'.",
    limits:
      'One run and one tool with two inputs, up to four steps, or three where a person changes a call before approving it, one call at a time (work-tool-calls-at-once has two). The reason that a failed call is recorded with is not compared. The ledger is kept in memory; effects-ledger.e2e-spec.ts checks the one in the database. What a person clears may take effect twice: they were told to look first.',
  },
  owns: [
    'src/contexts/work/application/commands/handlers/use-tool.handler.ts#UseToolHandler.execute',
    'src/contexts/work/application/commands/handlers/use-tool.handler.ts#UseToolHandler.reconciled',
    'src/contexts/work/domain/services/unknown-outcomes.ts#reconcilable',
    'src/contexts/work/domain/services/unknown-outcomes.ts#releaseCutoff',
    'src/shared-kernel/application/services/perform-once.ts#performOnce',
    'src/shared-kernel/application/services/perform-once.ts#performOnceAs',
  ],
  histories: HISTORIES,
  label: ({ tool, steps }) =>
    [
      `the tool ${tool}`,
      ...steps.map((step) =>
        step.kind === 'calls'
          ? `calls "${step.body}", the service ${step.served}`
          : step.kind === 'calls, changed by a person'
            ? `calls "Fixed.", approved as "Tested.", the service ${step.served}`
            : step.kind,
      ),
    ].join('; '),
  model: ({ tool, steps }): Expected => {
    type Known =
      | { readonly is: 'unknown'; readonly since: number }
      | { readonly is: 'answered'; readonly body: string };
    const known = new Map<string, Known>();
    const onService = new Set<string>();
    const outcomes: string[] = [];
    const sent: string[] = [];
    const recorded: string[] = [];
    const lookedUp: number[] = [];
    let minute = 0;
    let lost = false;

    for (const step of steps) {
      if (step.kind !== 'calls' && step.kind !== 'calls, changed by a person') {
        if (step.kind === '9 minutes pass' || step.kind === '11 minutes pass') {
          minute += PASSING[step.kind];
          continue;
        }
        if (step.kind === 'the runner is lost') {
          lost = true;
          continue;
        }
        const askedAt = minute - ASKED_AGO[step.kind];

        for (const [key, each] of known) {
          if (
            each.is === 'unknown' &&
            minute - each.since > 10 &&
            each.since < askedAt
          ) {
            known.delete(key);
          }
        }
        continue;
      }
      const { served } = step;
      const asked = step.kind === 'calls' ? step.body : 'Fixed.';
      const body = step.kind === 'calls' ? step.body : 'Tested.';
      const keyOf = (each: string) =>
        tool === 'cannot look it up, one key' ? 'one' : each;
      // What it hears of an earlier call, if that keeps it from being sent. It is known by what the run asked for, and by what was sent.
      const heardOf = (each: string): string | null => {
        const key = keyOf(each);
        const earlier = known.get(key);

        if (!earlier) {
          return null;
        }
        if (earlier.is === 'answered') {
          return earlier.body === each ? 'answered' : 'used with other inputs';
        }
        if (!tool.startsWith('looks') || minute - earlier.since < 10) {
          return 'may have taken effect';
        }
        if (lost) {
          return 'lost its runner';
        }
        lookedUp.push(earlier.since);
        if (tool === 'looks it up in vain') {
          return 'may have taken effect';
        }
        if (!onService.has(each)) {
          known.delete(key);
          return null;
        }
        known.set(key, { is: 'answered', body: each });
        recorded.push(`answered, ${each}, with the answer`);

        return 'answered';
      };
      const heard = heardOf(asked) ?? heardOf(body);

      if (heard !== null) {
        outcomes.push(heard);
        continue;
      }
      if (lost) {
        outcomes.push('lost its runner');
        continue;
      }
      sent.push(body);
      recorded.push(
        served === 'answers'
          ? `answered, ${body}, with the answer`
          : `failed, ${body}, with no answer`,
      );
      if (did(served)) {
        onService.add(body);
      }
      for (const each of new Map(
        [body, asked].map((one) => [keyOf(one), one]),
      )) {
        const [key, by] = each;

        if (served === 'answers') {
          known.set(key, { is: 'answered', body: by });
        } else if (served !== 'refuses') {
          known.set(key, { is: 'unknown', since: minute });
        }
      }
      outcomes.push(served === 'answers' ? 'answered' : 'failed');
    }

    return { outcomes, sent, recorded, lookedUp };
  },
  driver: noting(async ({ tool, steps }, observe) => {
    let now = new Date(START);
    let served: Served = 'answers';
    let lost = false;
    let asksFirst = false;
    const outcomes: string[] = [];
    const sent: string[] = [];
    const lookedUp: number[] = [];
    const onService = new Set<string>();
    const run = runWithTool({
      now: () => now,
      holds: () => !lost,
      tool: () => ({
        declared: commentTool(
          false,
          asksFirst
            ? ApprovalNeeded.of(COMMENT.value, 'It posts publicly.')
            : null,
        ),
        effectKey: () => (tool === 'cannot look it up, one key' ? 'one' : null),
        call: async (inputs) => {
          const body = bodyOf(inputs);

          sent.push(body);
          if (did(served)) {
            onService.add(body);
          }

          return servedAs(served);
        },
        ...(tool.startsWith('looks') && {
          reconcile: async (inputs, startedAt): Promise<ToolReconciliation> => {
            lookedUp.push((startedAt.getTime() - START) / MINUTE_MS);
            if (tool === 'looks it up in vain') {
              return { kind: 'unknown' };
            }

            return onService.has(bodyOf(inputs))
              ? TOOK_EFFECT
              : { kind: 'no-effect' };
          },
        }),
      }),
    });

    for (const step of steps) {
      switch (step.kind) {
        case 'calls':
          ({ served } = step);
          outcomes.push(await run.call(step.body));
          break;
        case 'calls, changed by a person': {
          ({ served } = step);
          asksFirst = true;
          const heard = await run.call('Fixed.');

          if (heard === 'waits for approval') {
            run.answer('approved', { body: 'Tested.' });
            outcomes.push(await run.call('Fixed.'));
          } else {
            outcomes.push(heard);
          }
          asksFirst = false;
          break;
        }
        case '9 minutes pass':
        case '11 minutes pass':
          now = new Date(now.getTime() + PASSING[step.kind] * MINUTE_MS);
          break;
        case 'the runner is lost':
          lost = true;
          break;
        case 'a person answers':
        case 'a person answers what it asked 11 minutes ago':
          // As TakeUpAnsweredRun does it.
          await run.effects.releaseStarted(
            'run:run_1:',
            UnknownOutcomes.releaseCutoff(
              new Date(now.getTime() - ASKED_AGO[step.kind] * MINUTE_MS),
              now,
            ),
          );
          break;
      }
    }

    observe('calls', {
      outcomes,
      sent,
      recorded: run.recorded.map(usedAs),
      lookedUp,
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'calls',
      'an effect is asked for again only where it cannot have happened',
      seen(observations, 'calls'),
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
      name: 'an answered call is sent again',
      law: 'an effect is asked for again only where it cannot have happened',
      history: {
        enumerated: HISTORIES.findIndex(
          ({ steps }) =>
            steps.length === 2 &&
            steps.every(
              (each) =>
                each.kind === 'calls' &&
                each.body === 'Fixed.' &&
                each.served === 'answers',
            ),
        ),
      },
      corrupt: saying('calls', {
        outcomes: ['answered', 'answered'],
        sent: ['Fixed.', 'Fixed.'],
        recorded: [
          'answered, Fixed., with the answer',
          'answered, Fixed., with the answer',
        ],
        lookedUp: [],
      }),
    },
  ],
});

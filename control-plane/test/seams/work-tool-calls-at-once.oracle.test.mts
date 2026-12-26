// Two calls of a run for the same effect at once: in step, or the second from beginning to end while the first waits for something.
//
//   the first waits for the service; the second is refused: the first may have taken effect
//   both in step; one is sent, the other is refused
//   the first is changed by a person to what the second asks for; one is sent
//   both look up a call that did nothing; the second sends it again and gets no answer; the first sends nothing
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import type { ToolReconciliation } from '@work/application/ports/integration-tools.port';
import { ApprovalNeeded } from '@work/domain/value-objects/approval-needed.vo';

import { noting, saying, seen } from './histories';
import {
  COMMENT,
  commentTool,
  runWithTool,
  type Served,
  servedAs,
  TOOK_EFFECT,
} from './tool-calls';

const START = Date.UTC(2026, 8, 12, 9);
const MINUTE_MS = 60_000;

const SERVED: readonly Served[] = [
  'answers',
  'refuses',
  'is silent, and did it',
  'is silent, and did nothing',
];
const BEFORE = ['nothing', ...SERVED] as const;
const WAITS = [
  'for the lookup',
  'for its hook',
  'for the service',
  'for nothing',
] as const;

interface History {
  readonly before: (typeof BEFORE)[number];
  readonly waits: (typeof WAITS)[number];
  readonly first: Served;
  readonly second: Served;
  // Whether the run asked for the first as something else, which a person changed into this call.
  readonly changed: boolean;
}

const HISTORIES: readonly History[] = BEFORE.flatMap((before) =>
  WAITS.flatMap((waits) =>
    SERVED.flatMap((first) =>
      SERVED.flatMap((second) =>
        [false, true].map((changed) => ({
          before,
          waits,
          first,
          second,
          changed,
        })),
      ),
    ),
  ),
);

oracleProperty({
  id: 'work-tool-calls-at-once',
  law: {
    statement:
      'However two calls for the same effect meet, one is sent only while no other is out, after none was answered, and after each that got no answer was looked up and found to have done nothing. So the effect happens once at most.',
    authority:
      "perform-once.ts and effects.port.ts: a claim holds the effect for one caller. use-tool.handler.spec.ts: 'never happens again after a call that got no answer, and says it may already have'. That it holds for two calls at once is the code's own promise in the comment of EffectsPort.claim.",
    limits:
      'Two calls, in step or the second whole within one wait of the first, after at most one earlier call, 11 minutes before. A person may have changed the first into the call that the other two make. A call that is refused after more than ten minutes frees the effect without naming its own claim, so it could free that of a later call: no call may run that long, and none does here. The tool looks up what it did, and its answer can be old by the time that it comes. The ledger is kept in memory; effects-ledger.e2e-spec.ts checks the one in the database.',
  },
  owns: [
    'src/contexts/work/application/commands/handlers/use-tool.handler.ts#UseToolHandler.execute',
    'src/contexts/work/application/commands/handlers/use-tool.handler.ts#UseToolHandler.reconciled',
    'src/shared-kernel/application/services/perform-once.ts#performOnce',
  ],
  histories: HISTORIES,
  label: ({ before, waits, first, second, changed }) =>
    `${changed ? 'the first is changed by a person; ' : ''}${before === 'nothing' ? 'no earlier call' : `an earlier call, where the service ${before}`}; ${waits === 'for nothing' ? 'both in step' : `the first waits ${waits}`}, then the service ${first}; for the second it ${second}`,
  model: () => ({ sentTooSoon: 0, happenedAtMostOnce: true }),
  driver: noting<History>(
    async ({ before, waits, first, second, changed }, observe) => {
      let now = new Date(START);
      // What the service does with each call that reaches it, by who sent it.
      let served: Served = 'answers';
      // In step, the service takes the calls as they come.
      const inStep: Served[] = [];
      let happened = 0;
      let out = 0;
      let answered = false;
      let calls = 0;
      // The tool asks a person about the next call only.
      let asksNext = false;
      // The calls without an answer that nobody looked up since.
      const unknown = new Set<number>();
      let sentTooSoon = 0;
      // Runs once, in the first wait of that kind.
      let meanwhile: { at: History['waits']; run: () => Promise<void> } | null =
        null;
      const waiting = async (at: History['waits']): Promise<void> => {
        if (meanwhile?.at !== at) {
          return;
        }
        const { run } = meanwhile;

        meanwhile = null;
        await run();
      };
      const run = runWithTool({
        now: () => now,
        hook: async () => {
          await waiting('for its hook');

          return { kind: 'allowed' };
        },
        tool: () => {
          const approval = asksNext
            ? ApprovalNeeded.of(COMMENT.value, 'It posts publicly.')
            : null;

          asksNext = false;

          return {
            declared: commentTool(false, approval),
            call: async () => {
              if (out > 0 || answered || unknown.size > 0) {
                sentTooSoon += 1;
              }
              const does = inStep.shift() ?? served;
              const call = (calls += 1);

              out += 1;
              await waiting('for the service');
              out -= 1;
              if (does === 'answers' || does === 'is silent, and did it') {
                happened += 1;
              }
              if (does === 'answers') {
                answered = true;
              } else if (does !== 'refuses') {
                unknown.add(call);
              }

              return servedAs(does);
            },
            reconcile: async (): Promise<ToolReconciliation> => {
              const found = happened > 0;
              const lookedUp = [...unknown];

              await waiting('for the lookup');
              if (found) {
                return TOOK_EFFECT;
              }
              for (const each of lookedUp) {
                unknown.delete(each);
              }

              return { kind: 'no-effect' };
            },
          };
        },
      });
      const callFirst = (): Promise<string> => {
        asksNext = changed;

        return run.call(changed ? 'Done.' : 'Fixed.');
      };

      if (before !== 'nothing') {
        served = before;
        await run.call('Fixed.');
        now = new Date(now.getTime() + 11 * MINUTE_MS);
      }
      if (changed) {
        await callFirst();
        run.answer('approved', { body: 'Fixed.' });
      }
      if (waits === 'for nothing') {
        inStep.push(first, second);
        await Promise.all([callFirst(), run.call('Fixed.')]);
        observe('sent', { sentTooSoon, happenedAtMostOnce: happened <= 1 });

        return;
      }
      meanwhile = {
        at: waits,
        run: async () => {
          served = second;
          await run.call('Fixed.');
          served = first;
        },
      };
      served = first;
      await callFirst();

      observe('sent', { sentTooSoon, happenedAtMostOnce: happened <= 1 });
    },
  ),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'sent',
      'no call is sent while another may take effect',
      seen(observations, 'sent'),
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
      name: 'an effect happens twice',
      law: 'no call is sent while another may take effect',
      history: { enumerated: 0 },
      corrupt: saying('sent', { sentTooSoon: 1, happenedAtMostOnce: false }),
    },
  ],
});

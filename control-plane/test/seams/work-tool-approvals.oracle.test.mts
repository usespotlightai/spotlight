// What stands between a call and its service, and what becomes of a person's approval: one call, then the same again with nothing in its way.
//
//   approved, the service refuses; again  // → sent both times on the one approval
//   approved, a hook denies it; again     // → sent once, on the approval that was handed back
//   approved, answered; again             // → sent once
//   approved with changes, no answer; the run asks for the changed call // → sent once, may have taken effect
//   the person blocks it                  // → never sent, nobody is asked
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import { LeaseLostError } from '@work/domain/exceptions/lease-lost.error';
import { ApprovalNeeded } from '@work/domain/value-objects/approval-needed.vo';
import { ToolRule } from '@work/domain/value-objects/tool-rule.vo';

import { noting, saying, seen } from './histories';
import {
  ALICE,
  COMMENT,
  commentTool,
  runWithTool,
  type Served,
  servedAs,
  usedAs,
} from './tool-calls';

const NOW = new Date(Date.UTC(2026, 8, 12, 9));
const nameOf = (person: UserId | null): string =>
  person === null ? 'the team' : person.equals(ALICE) ? 'Alice' : person.value;
const ASKED = 'Fixed.';
const EDITED = 'Fixed in #41.';

const RULES = ['none', 'allowed', 'needs-approval', 'blocked'] as const;
const DECISIONS = [
  'was not asked',
  'approved it',
  'approved it with changes',
  'dismissed it',
  'only said something',
] as const;
const HOOKS = ['allows', 'denies', 'is down'] as const;
const RUNNERS = [
  'stays',
  'is lost before the call',
  'is lost during it',
] as const;
const SERVED: readonly Served[] = [
  'answers',
  'refuses',
  'is silent, and did nothing',
];

interface Gates {
  readonly readOnly: boolean;
  readonly connected: boolean;
  readonly teamAsks: boolean;
  readonly rule: (typeof RULES)[number];
}

interface History extends Gates {
  readonly isolated: boolean;
  readonly decision: (typeof DECISIONS)[number];
  readonly hook: (typeof HOOKS)[number];
  readonly runner: (typeof RUNNERS)[number];
  readonly served: Served;
  // What the run calls next, where the person changed the first call.
  readonly next: 'the same' | 'the changed call';
  // Whether all calls of the tool have one key, as those of a tool that runs once, or each its own.
  readonly key: 'each its own' | 'one for all';
}

const BOTH = [false, true];

const GATES: readonly Gates[] = BOTH.flatMap((readOnly) =>
  BOTH.flatMap((connected) =>
    BOTH.flatMap((teamAsks) =>
      RULES.map((rule) => ({ readOnly, connected, teamAsks, rule })),
    ),
  ),
);

const isGated = ({ teamAsks, rule }: Gates): boolean =>
  teamAsks || rule === 'needs-approval';

// Only a call that reaches its hook can be denied there, and so on: what is never reached is not varied.
const WAYS = HOOKS.flatMap((hook) =>
  (hook === 'allows' ? RUNNERS : (['stays'] as const)).flatMap((runner) =>
    (runner === 'stays' && hook === 'allows'
      ? SERVED
      : (['answers'] as const)
    ).map((served) => ({ hook, runner, served })),
  ),
);

const HISTORIES: readonly History[] = GATES.flatMap((gates) =>
  BOTH.flatMap((isolated) =>
    (isGated(gates) && !isolated
      ? DECISIONS
      : (['was not asked'] as const)
    ).flatMap((decision) =>
      WAYS.flatMap((way) =>
        (decision === 'approved it with changes'
          ? (['the same', 'the changed call'] as const)
          : (['the same'] as const)
        ).flatMap((next) =>
          (decision === 'approved it with changes'
            ? (['each its own', 'one for all'] as const)
            : (['each its own'] as const)
          ).map((key) => ({ ...gates, isolated, decision, ...way, next, key })),
        ),
      ),
    ),
  ),
);

interface Expected {
  readonly outcomes: readonly string[];
  readonly sent: readonly string[];
  readonly hooked: readonly string[];
  // The uses that were recorded, each with the text that went out.
  readonly recorded: readonly string[];
  // What the task asked, and of whom, an earlier call included.
  readonly questions: readonly string[];
}

const answeredBy = (
  decision: History['decision'],
): Parameters<ReturnType<typeof runWithTool>['answer']> => {
  switch (decision) {
    case 'approved it':
      return ['approved'];
    case 'approved it with changes':
      return ['approved', { body: EDITED }];
    case 'dismissed it':
      return ['dismissed'];
    case 'only said something':
    case 'was not asked':
      return [];
  }
};

oracleProperty({
  id: 'work-tool-approvals',
  law: {
    statement:
      'A tool is called only once nothing is in its way, and the first thing in its way is what the run hears. A run that acts on nothing beyond its own result calls only what reads and what its team lets it call, and it asks no person for anything. Next a missing connection is asked for, and a tool that the person blocks is refused without a question. Where the person or the team asks to approve it, one question is asked, and the call waits: of that person alone where their rule asks, and of the team where only the team does. The person whose connection is missing is the one asked for it. What they dismissed stays refused. What they approved goes to the hooks and to the service as they changed it, once: a call that did not go through, or that the service failed, hands the approval back, so the next one needs no new question. If the run then asks for the changed call itself, that counts as sent too: it hears the same outcome, and nothing goes out. Each call that reached the service is recorded with what went out and what came back, unless its run lost its runner or works on its own.',
    authority:
      "use-tool.handler.spec.ts: 'asks them first where they ask to approve a tool the team allows', 'still asks the team where they allow a tool the team gates', 'asks only them, for the team’s reason, where both ask', 'asks that person to connect, sends nothing, and never asks for approval', 'refuses a tool that can change data before it asks anyone to connect, and calls nothing', 'asks no person to approve a read-only tool that a person’s rule gates, and calls nothing', 'sends nothing and asks nobody where they block it, whatever the team says', 'asks once while an answer from a person is still pending', 'calls the tool with what the person changed it to, where they approved it with changes', 'hands the approval back where the call it was spent on failed', 'hands a person’s approval back when a hook denies the call it was spent on', 'hands a person’s approval back when the hooks could not be called', 'calls nothing where the run moved on to another attempt while the hooks were called' and 'does not call a tool the person rejected, in their own words, without asking again'.",
    limits:
      'One tool of an integration, called twice, the second time with the same input or as the person changed it. Of one person only: that somebody else may not answer for them is not here. When a question is asked, and in which words, is not observed, nor the reason that a failed call is recorded with. Nobody connects, answers or changes a rule between the two calls. A tool that is not enabled, one that nothing provides and the calls of a chat are checked by the unit tests. A call that a person changed is known both by what the run asked for and by what was sent. Where the tool has one key for all its calls, it is known only by what the run asked for, so the changed call is refused with the answer.',
  },
  owns: [
    'src/contexts/work/application/commands/handlers/use-tool.handler.ts#UseToolHandler.execute',
    'src/contexts/work/application/commands/handlers/use-tool.handler.ts#UseToolHandler.used',
    'src/contexts/work/application/services/task-run-work.ts#TaskRunWork.clearFor',
    'src/contexts/work/application/services/task-run-work.ts#TaskRunWork.returned',
    'src/contexts/work/application/services/task-run-work.ts#TaskRunWork.askToConnect',
    'src/contexts/work/domain/services/stricter-rule.ts#of',
    'src/contexts/work/domain/services/tool-enablement.ts#assertCallable',
  ],
  histories: HISTORIES,
  label: (each) =>
    [
      each.isolated ? 'a run on its own' : 'a run of a task',
      each.readOnly ? 'a tool that reads' : 'a tool that changes something',
      ...(each.connected ? [] : ['not connected']),
      ...(each.teamAsks ? ['the team asks'] : []),
      `the rule of the person: ${each.rule}`,
      `a person ${each.decision}`,
      `the hook ${each.hook}`,
      `the runner ${each.runner}`,
      `the service ${each.served}`,
      ...(each.decision === 'approved it with changes'
        ? [`then it calls ${each.next}`, `the keys: ${each.key}`]
        : []),
    ].join('; '),
  model: (history): Expected => {
    const { readOnly, connected, teamAsks, rule, isolated } = history;
    const { decision, hook, runner, served } = history;
    const gated = isGated(history);
    // Where the rule of the person asks, nobody else is asked.
    const approve =
      rule === 'needs-approval' ? 'approve, of Alice' : 'approve, of the team';
    const before: Expected['questions'] =
      decision === 'was not asked' ? [] : [approve];
    const never = (says: string, questions = before): Expected => ({
      outcomes: [says, says],
      sent: [],
      hooked: [],
      recorded: [],
      questions,
    });

    if (isolated && (!readOnly || teamAsks)) {
      return never('kept to itself');
    }
    if (!connected) {
      return isolated
        ? never('asks no person')
        : never('waits for a connection', [...before, 'connect, of Alice']);
    }
    if (rule === 'blocked') {
      return never('blocked by the person');
    }
    if (gated && isolated) {
      return never('asks no person');
    }
    if (decision === 'dismissed it') {
      return never('dismissed');
    }
    if (gated && !decision.startsWith('approved')) {
      return never('waits for approval', [...before, approve]);
    }

    const body = decision === 'approved it with changes' ? EDITED : ASKED;
    // A run on its own has no hooks, and its uses are not recorded.
    const heard = isolated ? 'allows' : hook;
    const hooked = isolated ? [] : [body];
    const recorded = (...uses: readonly ('failed' | 'answered')[]) =>
      isolated
        ? []
        : uses.map(
            (each) =>
              `${each}, ${body}, ${each === 'answered' ? 'with the answer' : 'with no answer'}`,
          );
    const twice = (first: string, sentFirst: boolean): Expected => ({
      outcomes: [first, 'answered'],
      sent: sentFirst ? [body, body] : [body],
      hooked: [...hooked, ...hooked],
      recorded: sentFirst
        ? recorded('failed', 'answered')
        : recorded('answered'),
      questions: before,
    });

    if (heard !== 'allows') {
      return twice(
        heard === 'denies' ? 'denied by a hook' : 'the hooks are down',
        false,
      );
    }
    if (runner !== 'stays') {
      return twice('lost its runner', false);
    }
    if (served === 'refuses') {
      return twice('failed', true);
    }
    if (served !== 'answers') {
      return readOnly
        ? twice('failed', true)
        : {
            outcomes: ['failed', 'may have taken effect'],
            sent: [body],
            hooked,
            recorded: recorded('failed'),
            questions: before,
          };
    }
    if (!readOnly) {
      return {
        // Under one key Spotlight knows the call by what the run asked for.
        outcomes: [
          'answered',
          history.key === 'one for all' && history.next === 'the changed call'
            ? 'used with other inputs'
            : 'answered',
        ],
        sent: [body],
        hooked,
        recorded: recorded('answered'),
        questions: before,
      };
    }

    // It may read again, but each approval is for one call.
    return gated
      ? {
          outcomes: ['answered', 'waits for approval'],
          sent: [body],
          hooked,
          recorded: recorded('answered'),
          questions: [...before, approve],
        }
      : {
          outcomes: ['answered', 'answered'],
          sent: [body, body],
          hooked: [...hooked, ...hooked],
          recorded: recorded('answered', 'answered'),
          questions: before,
        };
  },
  driver: noting<History>(async (history, observe) => {
    const { decision, isolated, rule } = history;
    // An earlier question came from a tool that was connected, before the person blocked it.
    let gates: Gates = {
      ...history,
      connected: true,
      rule: rule === 'blocked' ? 'none' : rule,
    };
    let clear = false;
    const sent: string[] = [];
    const run = runWithTool({
      isolated,
      now: () => NOW,
      hook: async () => {
        if (clear || history.hook === 'allows') {
          return { kind: 'allowed' };
        }
        if (history.hook === 'is down') {
          throw new Error('the hooks are down');
        }

        return { kind: 'denied', reason: 'not on a Friday.' };
      },
      holds: () => clear || history.runner !== 'is lost before the call',
      tool: () => ({
        declared: commentTool(
          gates.readOnly,
          gates.teamAsks
            ? ApprovalNeeded.of(COMMENT.value, 'It posts publicly.')
            : null,
        ),
        missing: gates.connected
          ? null
          : {
              integration: 'linear',
              integrationName: 'Linear',
              personId: ALICE.value,
              because: 'not-connected',
              host: null,
            },
        personRule:
          gates.rule === 'none'
            ? null
            : {
                rule: ToolRule.of(gates.rule),
                personId: ALICE,
                personName: 'Alice',
              },
        effectKey: () => (history.key === 'one for all' ? 'one' : null),
        call: async (inputs) => {
          if (!clear && history.runner === 'is lost during it') {
            throw new LeaseLostError('run_1', 1);
          }
          sent.push(inputs.requiredText(COMMENT, 'body'));

          return servedAs(clear ? 'answers' : history.served);
        },
      }),
    });

    if (decision !== 'was not asked') {
      await run.call(ASKED);
      run.answer(...answeredBy(decision));
    }
    gates = history;
    const first = await run.call(ASKED);

    clear = true;
    const second = await run.call(history.next === 'the same' ? ASKED : EDITED);

    observe('calls', {
      outcomes: [first, second],
      sent,
      hooked: run.hooked.map(({ body }) => body),
      recorded: run.recorded.map(usedAs),
      questions: run
        .task()
        .notes.flatMap((each) => [
          ...(each.approval
            ? [`approve, of ${nameOf(each.approval.askedOf)}`]
            : []),
          ...(each.connectionAsk
            ? [`connect, of ${nameOf(each.connectionAsk.personId)}`]
            : []),
        ]),
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'calls',
      'a call goes out once nothing is in its way, on one approval',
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
      name: 'a blocked tool is called',
      law: 'a call goes out once nothing is in its way, on one approval',
      history: {
        enumerated: HISTORIES.findIndex(
          ({ connected, rule }) => connected && rule === 'blocked',
        ),
      },
      corrupt: saying('calls', {
        outcomes: ['answered', 'answered'],
        sent: [ASKED],
        hooked: [ASKED],
        recorded: ['answered, Fixed., with the answer'],
        questions: [],
      }),
    },
  ],
});

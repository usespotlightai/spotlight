// The rules of a profile that say what an agent may do: read, edit or execute, all of it or what a pattern names.
//
//   allow edit, deny edit         // → edit is denied, whichever comes first
//   deny execute(rm *)            // → execute is allowed, except for that
import { planOf } from '@runs/domain/services/permission-plan';
import type {
  PermissionDecision,
  PermissionKind,
  PermissionRuleParts,
} from '@runs/domain/value-objects/ready-profile';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

const KINDS: readonly PermissionKind[] = ['read', 'edit', 'execute'];

const DECISIONS: readonly PermissionDecision[] = ['allow', 'ask', 'deny'];

const RULES: readonly PermissionRuleParts[] = [
  ...KINDS.flatMap((kind) =>
    DECISIONS.map((decision) => ({ kind, decision, pattern: null })),
  ),
  ...KINDS.flatMap((kind) =>
    (['allow', 'deny'] as const).map((decision) => ({
      kind,
      decision,
      pattern: 'src/**',
    })),
  ),
];

const said = ({ decision, kind, pattern }: PermissionRuleParts): string =>
  `${decision} ${kind}${pattern === null ? '' : `(${pattern})`}`;

oracleProperty({
  id: 'runs-permission-plan',
  law: {
    statement:
      'For each kind of action the strictest rule for all of it decides, in whatever order the rules come: deny before ask before allow. With no such rule it is allowed. Rules with a pattern are the exceptions of their kind, kept in order, and change nothing else.',
    authority:
      "permission-plan.spec.ts: 'allows every kind no rule names', 'lets the strictest bare rule of a kind decide the rest of it' and 'keeps rules with a pattern as exceptions to their own kind'.",
    limits:
      'Up to three rules and one pattern. How each harness is told of the plan, and whether it obeys, is in the specs of the harnesses.',
  },
  owns: ['src/contexts/runs/domain/services/permission-plan.ts#planOf'],
  histories: sequences(RULES, 3),
  label: (rules) => rules.map(said).join(', ') || 'no rules',
  resolve: (rules) => rules,
  model: (rules) =>
    KINDS.map((kind) => {
      const isSaid = (decision: PermissionDecision): boolean =>
        rules.some(
          (each) =>
            each.kind === kind &&
            each.pattern === null &&
            each.decision === decision,
        );

      return {
        kind,
        otherwise: isSaid('deny') ? 'deny' : isSaid('ask') ? 'ask' : 'allow',
        isNamed: isSaid('deny') || isSaid('ask') || isSaid('allow'),
        exceptions: rules
          .filter((each) => each.kind === kind && each.pattern !== null)
          .map(said),
      };
    }),
  driver: noting((rules: readonly PermissionRuleParts[], observe) => {
    observe(
      'outcome',
      planOf(rules).map(({ kind, otherwise, bare, exceptions }) => ({
        kind,
        otherwise,
        isNamed: bare?.decision === otherwise,
        exceptions: exceptions.map(said),
      })),
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'outcome',
      'the strictest rule decides',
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
      law: 'the strictest rule decides',
      history: { enumerated: 0 },
      corrupt: saying('outcome', null),
    },
  ],
});

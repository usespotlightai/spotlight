// Which workloads a pattern of an OIDC trust lets in.
//
//   a/*    // → lets a/, a/a and a//a in, and not a
//   *         // → refused as a subject: it names no owner
//   https://*    // → refused too: https:// is no owner
import { ClaimPattern } from '@identity/domain/value-objects/claim-pattern.vo';
import { WorkloadRule } from '@identity/domain/value-objects/workload-rule.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

const ISSUER = 'https://token.actions.githubusercontent.com';

interface History {
  readonly pattern: string;
  readonly claimed: string;
}

const PATTERNS = sequences(['a', '/', '*'], 4)
  .map((each) => each.join(''))
  .filter((each) => each !== '');

const CLAIMED = sequences(['a', '/'], 5).map((each) => each.join(''));

// By its meaning: a * stands for every beginning of the rest, and any other character for itself.
const letsIn = (pattern: string, claimed: string): boolean => {
  if (pattern === '') {
    return claimed === '';
  }

  if (pattern[0] !== '*') {
    return (
      claimed[0] === pattern[0] && letsIn(pattern.slice(1), claimed.slice(1))
    );
  }

  return Array.from({ length: claimed.length + 1 }, (_, at) => at).some((at) =>
    letsIn(pattern.slice(1), claimed.slice(at)),
  );
};

// Whether a rule takes the pattern as its subject, written out. The other patterns are not tried as one.
const AS_SUBJECT: ReadonlyMap<string, 'taken' | 'refused'> = new Map([
  ['a', 'taken'],
  ['/', 'taken'],
  ['a/a', 'taken'],
  ['a/*', 'taken'],
  ['aa/*', 'taken'],
  ['a/**', 'taken'],
  ['a/*a', 'taken'],
  ['a/*/', 'taken'],
  ['repo:acme/*', 'taken'],
  ['https://acme.example/*', 'taken'],
  ['spiffe://acme.example/*', 'taken'],
  ['organization:acme:*', 'taken'],
  ['repository_owner:acme:*', 'taken'],
  ['repository_owner_id:42:*', 'taken'],
  ['*', 'refused'],
  ['/*', 'refused'],
  ['//*', 'refused'],
  ['repo:/*', 'refused'],
  ['https://*', 'refused'],
  ['https://acme*', 'refused'],
  ['spiffe://*', 'refused'],
  ['organization:*', 'refused'],
  ['organization::*', 'refused'],
  ['organization:ac*', 'refused'],
  ['repository_owner_id:4*', 'refused'],
  ['environment:production:*', 'refused'],
  ['my_organization:acme:*', 'refused'],
  ['**', 'refused'],
  ['a*', 'refused'],
  ['*a', 'refused'],
  ['aaa*', 'refused'],
  ['*/', 'refused'],
  ['*/*', 'refused'],
  ['*/a', 'refused'],
  ['a*/', 'refused'],
  ['a*/*', 'refused'],
  ['a*/a', 'refused'],
]);

// What each of the longer patterns is tried for.
const LONGER = [...AS_SUBJECT.keys()]
  .filter((each) => each.includes(':'))
  .flatMap((pattern): readonly History[] => [
    { pattern, claimed: pattern.replaceAll('*', 'x/y') },
    { pattern, claimed: pattern.replaceAll('*', '') },
    { pattern, claimed: 'x' },
  ]);

const ruleOf = (subject: string, claims: Record<string, string>) =>
  WorkloadRule.of({ issuer: ISSUER, audience: 'spotlight', subject, claims });

oracleProperty({
  id: 'oidc-claim-patterns',
  law: {
    statement:
      'A pattern lets in exactly the claims that it spells, where each * stands for any run of characters, none included. A rule lets a workload in only if its subject and every named claim match, it carries each of them, and issuer and audience are those of the rule. Before a * in its subject, a rule must have a complete name that ends with a /, or one of the three prefixes for an owner with a complete name and a colon. A rule that was stored without either is read and matches nothing.',
    authority:
      "claim-pattern.vo.spec.ts: 'lets * match any run of characters, none included', 'treats every other character as itself'. workload-rule.vo.spec.ts: 'requires every claim it names to be carried and to match', 'rejects a subject that would match every owner its issuer signs for'.",
    limits:
      'Every pattern of up to four characters and every claim of up to five, over two characters and *, and the longer patterns in AS_SUBJECT with three claims each. Which subjects are taken is written out there, and no other is tried as one. The name before the / need not be an owner: ref:refs/*, environment:prod/*, head_ref:feature/* and https://github.com/* are taken, and so is job_workflow_ref:acme/*, which names the owner of the workflow and not of the caller.',
  },
  owns: [
    'src/contexts/identity/domain/value-objects/claim-pattern.vo.ts#ClaimPattern.matches',
    'src/contexts/identity/domain/value-objects/workload-rule.vo.ts#WorkloadRule.matches',
    'src/contexts/identity/domain/value-objects/workload-rule.vo.ts#WorkloadRule.of',
    'src/contexts/identity/domain/value-objects/workload-rule.vo.ts#WorkloadRule.stored',
  ],
  histories: [
    ...PATTERNS.flatMap((pattern) =>
      CLAIMED.map((claimed): History => ({ pattern, claimed })),
    ),
    ...LONGER,
  ],
  label: ({ pattern, claimed }) => `${pattern} for "${claimed}"`,
  resolve: (history: History) => history,
  model: ({ pattern, claimed }) => {
    const isIn = letsIn(pattern, claimed);
    const asSubject = AS_SUBJECT.get(pattern);

    return {
      pattern: isIn,
      subject: asSubject === 'taken' ? isIn : (asSubject ?? 'not tried'),
      stored: asSubject ? asSubject === 'taken' && isIn : 'not tried',
      claim: isIn,
      withoutTheClaim: false,
      fromAnotherIssuer: false,
      forAnotherAudience: false,
    };
  },
  driver: noting(({ pattern, claimed }, observe) => {
    const workload = {
      issuer: ISSUER,
      subject: 'repo:acme/platform',
      audiences: ['another', 'spotlight'],
      customClaims: { ref: claimed },
    };
    const rule = ruleOf('repo:acme/*', { ref: pattern });
    const asSubject = (): boolean | 'refused' | 'not tried' => {
      if (!AS_SUBJECT.has(pattern)) {
        return 'not tried';
      }

      try {
        return ruleOf(pattern, {}).matches({ ...workload, subject: claimed });
      } catch (error) {
        if (String(error).includes('must name one owner')) {
          return 'refused';
        }

        throw error;
      }
    };

    observe('lets in', {
      pattern: ClaimPattern.of(pattern).matches(claimed),
      subject: asSubject(),
      stored: AS_SUBJECT.has(pattern)
        ? WorkloadRule.stored({
            issuer: ISSUER,
            audience: 'spotlight',
            subject: pattern,
            claims: {},
          }).matches({ ...workload, subject: claimed })
        : 'not tried',
      claim: rule.matches(workload),
      withoutTheClaim: rule.matches({ ...workload, customClaims: {} }),
      fromAnotherIssuer: rule.matches({ ...workload, issuer: `${ISSUER}/` }),
      forAnotherAudience: rule.matches({ ...workload, audiences: ['another'] }),
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'lets in',
      'only what the pattern spells',
      seen(observations, 'lets in'),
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
      name: 'nothing is let in',
      law: 'only what the pattern spells',
      history: { enumerated: 0 },
      corrupt: saying('lets in', null),
    },
  ],
});

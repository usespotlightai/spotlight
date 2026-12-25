// Whether the fix of a usage pattern belongs in the config of the station or in the code.
//
//   a call of a tool the harness does not have             // → the config
//   gh pr create, signed out                               // → the config: Spotlight opens pull requests
//   spotlight reply refused an option                      // → the config: it says how to call it
//   spotlight reply got a 502                              // → not the config
//   npm test failed                                        // → the code
import { spotlightToolFaultOf } from '@maintenance/domain/services/spotlight-tool-faults';
import {
  namedConfigElementOf,
  usagePatternTypeOf,
} from '@maintenance/domain/services/usage-pattern-type';
import type { UsageDetector } from '@maintenance/domain/value-objects/usage-detector';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

// ---- What a detector found ----

interface Call {
  readonly tool: string;
  readonly command: string | null;
  readonly error: string;
  // The part of the config it names; null when it names none.
  readonly names: string | null;
  // What it names when only the call is known, not its error.
  readonly namesByCall: string | null;
}

const CALLS: readonly Call[] = [
  {
    tool: 'bash',
    command: null,
    error: 'No such tool available: bash',
    names: 'tool bash',
    namesByCall: null,
  },
  {
    tool: 'Skill',
    command: 'release-notes',
    error: 'Unknown skill: release-notes',
    names: 'skill release-notes',
    namesByCall: 'skill release-notes',
  },
  {
    tool: 'Skill',
    command: null,
    error: 'Unknown skill',
    names: 'skill Skill',
    namesByCall: 'skill Skill',
  },
  ...[
    'unknown flag: --quietly',
    '--to is required',
    'the task has no pull request',
  ].map((error) => ({
    tool: 'Bash',
    command: 'spotlight handover',
    error,
    names: 'spotlight-command spotlight handover',
    namesByCall: null,
  })),
  ...[
    'reply: N Bad Gateway',
    'reply: 502 Bad Gateway',
    'could not reach Spotlight',
    'dial tcp 10.0.0.1:443: i/o timeout',
    'panic: runtime error',
    "this is not this run's token",
  ].map((error) => ({
    tool: 'Bash',
    command: 'spotlight reply',
    error,
    names: null,
    namesByCall: null,
  })),
  ...['gh pr create', 'gh pr edit'].flatMap((command) =>
    [
      'To get started, please run: gh auth login',
      'Resource not accessible by integration',
      'must have push access to the repository',
    ].map((error) => ({
      tool: 'Bash',
      command,
      error,
      names: `spotlight-tool ${command}`,
      namesByCall: null,
    })),
  ),
  {
    tool: 'Bash',
    command: 'gh issue view',
    error: 'You are not logged into any GitHub hosts',
    names: 'spotlight-tool gh issue view',
    namesByCall: null,
  },
  ...[
    ['Bash', 'gh issue view', 'Resource not accessible by integration'],
    ['Bash', 'gh pr create', 'a pull request already exists'],
    ['Bash', 'spotlightctl', 'unknown flag: --quietly'],
    ['Bash', 'npm test', 'spotlight: 3 tests failed'],
    ['Read', null, 'File does not exist.'],
    // Another tool that says the same words.
    ['Fetch', 'gh pr create', 'gh auth login'],
    ['Fetch', 'spotlight reply', '--to is required'],
  ].map(([tool, command, error]) => ({
    tool: tool ?? '',
    command,
    error: error ?? '',
    names: null,
    namesByCall: null,
  })),
];

const CAUSES = ['none', 'the prompt asks for it', 'an agent found it'] as const;

const DETECTORS = [
  'cost-outlier',
  'unused-skill',
  'context-pressure',
  'hand-off-bounce',
  'checks-after-hand-over',
  'needless-ask',
  'failing-tool-call',
  'ineffective-memory',
  'retry-loop',
  'slow-setup',
  'rediscovery',
  'wasted-order',
] as const satisfies readonly UsageDetector[];

interface History {
  readonly detector: UsageDetector;
  // Null when the subject cannot be read.
  readonly call: Call | null;
  readonly cause: (typeof CAUSES)[number];
  // The harness wraps an error in its own tags.
  readonly wrapped: boolean;
}

const HISTORIES: readonly History[] = DETECTORS.flatMap((detector) =>
  [...CALLS, null].flatMap((call) =>
    CAUSES.flatMap((cause) =>
      [false, true].map((wrapped) => ({ detector, call, cause, wrapped })),
    ),
  ),
);

// ---- The model ----

interface Expected {
  // The tool of Spotlight that does what the call tried, whatever the detector.
  readonly spotlightDoes: 'pull-request' | 'github' | null;
  readonly names: string | null;
  readonly about: string;
}

// What a detector finds when nothing names the config.
const USUALLY: Readonly<Record<UsageDetector, string>> = {
  'cost-outlier': 'station',
  'unused-skill': 'station',
  'context-pressure': 'station',
  'hand-off-bounce': 'process',
  'checks-after-hand-over': 'codebase',
  'needless-ask': 'station',
  'failing-tool-call': 'codebase',
  'ineffective-memory': 'memory',
  'retry-loop': 'codebase',
  'slow-setup': 'codebase',
  rediscovery: 'memory',
  'wasted-order': 'station',
};

const namedIn = ({ detector, call, cause }: History): string | null => {
  if (cause === 'the prompt asks for it') {
    return 'prompt Run it twice';
  }

  if (cause === 'an agent found it') {
    return 'hand-back The image lacks jq';
  }

  // A retried call is known without its error.
  return detector === 'failing-tool-call'
    ? (call?.names ?? null)
    : detector === 'retry-loop'
      ? (call?.namesByCall ?? null)
      : null;
};

const spotlightDoes = (call: Call | null): Expected['spotlightDoes'] => {
  if (
    call?.names?.startsWith('spotlight-tool gh pr') ||
    call?.error === 'the task has no pull request'
  ) {
    return 'pull-request';
  }

  return call?.names?.startsWith('spotlight-tool') ? 'github' : null;
};

const expectedOf = (history: History): Expected => {
  const names = namedIn(history);
  const usually = USUALLY[history.detector];

  return {
    spotlightDoes: spotlightDoes(history.call),
    names,
    about: usually === 'codebase' && names !== null ? 'station' : usually,
  };
};

// ---- The driver ----

const found = ({ detector, call, cause, wrapped }: History): Expected => {
  const said =
    call && wrapped
      ? `<tool_use_error>${call.error}</tool_use_error>`
      : call?.error;
  const finding = {
    detector,
    subject:
      call === null
        ? 'not a list'
        : JSON.stringify([call.tool, call.command, said]),
    configCause: {
      none: null,
      'the prompt asks for it': {
        kind: 'prompt' as const,
        quote: 'Run it twice',
      },
      'an agent found it': {
        kind: 'hand-back' as const,
        note: 'The image lacks jq',
      },
    }[cause],
  };
  const named = namedConfigElementOf(finding);

  return {
    spotlightDoes:
      call && spotlightToolFaultOf({ ...call, error: said ?? null }),
    names: named && `${named.kind} ${named.name}`,
    about: usagePatternTypeOf(finding),
  };
};

oracleProperty({
  id: 'maintenance-config-or-code',
  law: {
    statement:
      'A usage pattern whose detector usually finds faults in the code is about the station config when the config is known to cause it, or when the failing call names a part of it: a tool the harness does not have, a skill, a command of Spotlight that was refused for how it was called, or a call of gh that Spotlight has a tool for. A command of Spotlight that failed or could not reach it, and every other failing call, leave it in the code. Of the calls Spotlight has a tool for, opening or changing a pull request is one kind, a handover refused for the missing pull request is of that kind too, and every other call of gh is the second. The tags of the harness change nothing. A pattern of any other detector keeps its type.',
    authority:
      "usage-pattern-type.spec.ts: 'is about the station when a failing call names a tool the harness does not provide', 'is about the station when a failing or repeated call uses the skill tool of the harness', 'is about the station when Spotlight refuses how its own CLI is called', 'stays about the code when Spotlight fails, or cannot be reached, on a call of its CLI', 'reads only Spotlight’s own CLI that way, not a program or call that merely mentions it', 'is about the station when its cause is in the station config, whatever its evidence names', 'keeps the type its detector finds for the other detectors' and 'stays about the code when the call fails for its own reasons'.",
    limits:
      'The calls in the list, not all words that gh or Spotlight can say. Where a pattern of the config is filed is not checked here.',
  },
  owns: [
    'src/contexts/maintenance/domain/services/usage-pattern-type.ts#usagePatternTypeOf',
    'src/contexts/maintenance/domain/services/usage-pattern-type.ts#namedConfigElementOf',
    'src/contexts/maintenance/domain/services/usage-pattern-type.ts#toolCallOf',
    'src/contexts/maintenance/domain/services/usage-pattern-type.ts#failedInSpotlight',
    'src/contexts/maintenance/domain/services/spotlight-tool-faults.ts#spotlightToolFaultOf',
  ],
  histories: HISTORIES,
  label: ({ detector, call, cause, wrapped }) =>
    `${detector}: ${call ? `${call.tool} ${call.command ?? ''} said ${call.error}` : 'a subject nobody can read'}${wrapped ? ', in tags' : ''}; known cause: ${cause}`,
  model: expectedOf,
  driver: noting((history, observe) => {
    observe('about', found(history));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'about',
      'the config when it names a part of it, else what its detector finds',
      seen(observations, 'about'),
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
      name: 'an expensive station is a fault in the code',
      law: 'the config when it names a part of it, else what its detector finds',
      history: { enumerated: 0 },
      corrupt: saying('about', {
        spotlightDoes: null,
        names: null,
        about: 'codebase',
      }),
    },
  ],
});

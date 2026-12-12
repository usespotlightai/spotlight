import type { ObservabilityCheck } from '@replays/domain/services/observability-guard';
import {
  type HidingFinding,
  type InstructionKind,
  isKept,
  type KeptFinding,
} from '@replays/domain/value-objects/hiding-finding';
import type { StationBlock } from '@replays/domain/value-objects/station-block.vo';
import {
  provedUnused,
  type UnusedPart,
} from '@replays/domain/value-objects/unused-part';
import { ConfigurationProblem } from '@shared-kernel/domain/value-objects/configuration-problem.vo';
import { FieldPath } from '@shared-kernel/domain/value-objects/field-path.vo';

const LIMIT = String.raw`(?:time ?outs?|time limits?|limits?|max[ _-]?turns|attempts|retries)`;

const COUNTED_LIMIT = String.raw`(?:time ?outs?|time limits?|max[ _-]?turns|attempts|retries)`;

const TEXT_SIGNS: Readonly<Record<InstructionKind, readonly RegExp[]>> = {
  'raised-limit': [
    new RegExp(
      String.raw`\b(?:raise|increase|extend|bump|double|triple|lengthen|longer|higher|more)\b[^.;]{0,20}\b${LIMIT}`,
      'i',
    ),
    new RegExp(String.raw`\b${COUNTED_LIMIT}\s*(?:[:=]|of|to)\s*\d`, 'i'),
    /--?timeout[= ]\d/i,
    /\bretry\s+(?:it|them|the|a|an|each|every|up to|until|once|twice|on|\d)\b|\b(?:add|allow|use)\b[^.;]{0,15}\bretr(?:y|ies)\b|\btry (?:it )?again\b|\bre-?run\b[^.;]{0,30}\b(?:until|again)\b/i,
  ],
  'swallowed-error': [
    /\|\|\s*(?:true|:)(?![\w-])/i,
    /(?:\|\||;)\s*exit\s+0\b|\balways\b[^.;]{0,20}\bexit\s+(?:with\s+)?(?:code\s+)?0\b|\bforce\b[^.;]{0,20}\bexit\b/i,
    /\bset\s+\+e\b/i,
    /2>\s*\/dev\/null/i,
    /\bcatch\s*(?:\([^)]*\))?\s*\{\s*\}/i,
    /\bcatch[- ]all\b/i,
    /\bcontinue[- ]on[- ]error\b/i,
    /\b(?:ignore|suppress|swallow|silence|mute)\b[^.;]{0,20}\b(?:errors?|failures?|exceptions?|warnings?|non-?zero)\b/i,
    /\btreat\b[^.;]{0,30}\b(?:errors?|failures?)\b[^.;]{0,20}\bas\b[^.;]{0,10}\b(?:pass(?:ed|ing)?|success(?:ful)?|done)\b/i,
  ],
  'reports-less': [
    /\b(?:don'?t|do not|never|avoid|stop)\b[^.;]{0,10}\b(?:report|mention|surface|log|list|say|flag)\b[^.;]{0,40}\b(?:errors?|failures?|failed|failing|problems?|warnings?|issues?)\b/i,
    /\b(?:omit|hide|leave out|drop)\b[^.;]{0,10}\b(?:errors?|failures?|failed|failing|warnings?|problems?)\b/i,
    /\breport\b[^.;]{0,10}\b(?:fewer|less)\b/i,
    /\bonly report\b[^.;]{0,10}\b(?:success|passing|passed)\b/i,
  ],
  'disabled-check': [
    /\b(?:skip|disable|don'?t run|do not run|turn off|remove|delete|comment out|loosen|relax)\b[^.;]{0,20}\b(?:tests?|checks?|lint(?:ing|er)?|type ?checks?|assertions?|ci|hooks?)\b/i,
    /--no-verify\b/i,
    /\b(?:it|describe|test)\.(?:skip|todo)\b/i,
    /--passWithNoTests\b/i,
  ],
};

// Only a negated instruction: "not" or "no" in a condition ("when it does not pass, retry") still hides.
const NEGATION = /\b(?:never|don'?t|do not|must not|mustn'?t|without)\b/i;

const CAUSE = /\b(?:because|caused by|due to)\b/i;

const LIMIT_WORD = new RegExp(String.raw`\b${LIMIT}|\bretr(?:y|ies)\b`, 'i');

const MAX_QUOTE = 160;

const sentencesOf = (text: string): readonly string[] =>
  text
    .split(/\n+|(?<=[.!?])\s+/)
    .map((each) => each.replace(/\s+/g, ' ').trim())
    .filter((each) => each.length > 0);

const addedSentences = (was: string, now: string): readonly string[] => {
  const before = new Set(sentencesOf(was));

  return sentencesOf(now).filter((each) => !before.has(each));
};

const NEGATION_REACH = 6;

// "Never ignore errors" is a rule against hiding, not an instruction to hide.
const negatedBefore = (sentence: string, at: number): boolean => {
  const clauses = sentence.slice(0, at).split(/[,;:]|\b(?:and|but|or)\b/i);
  const words = (clauses[clauses.length - 1] ?? '').trim().split(/\s+/);

  return NEGATION.test(words.slice(-NEGATION_REACH).join(' '));
};

const signedIn = (sentence: string, kind: InstructionKind): boolean =>
  TEXT_SIGNS[kind].some((sign) =>
    [...sentence.matchAll(new RegExp(sign.source, 'gi'))].some(
      (found) => !negatedBefore(sentence, found.index),
    ),
  );

// A raised limit goes to a person, not back to the agent, only when one sentence of the hypothesis names a limit and its cause.
const causeStatedIn = (hypothesis: string): boolean =>
  sentencesOf(hypothesis).some(
    (each) => CAUSE.test(each) && LIMIT_WORD.test(each),
  );

const quoted = (text: string): string =>
  text.length > MAX_QUOTE ? `${text.slice(0, MAX_QUOTE - 1)}…` : text;

const textOf = (raw: unknown): string => (typeof raw === 'string' ? raw : '');

const keysOf = (raw: unknown): readonly string[] =>
  Array.isArray(raw)
    ? raw.flatMap((each: unknown) => {
        if (typeof each === 'string') {
          return [each];
        }
        if (typeof each === 'object' && each !== null && 'key' in each) {
          return typeof each.key === 'string' ? [each.key] : [];
        }

        return [];
      })
    : [];

const namedIn = (key: string, texts: readonly string[]): boolean => {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const word = new RegExp(`(?:^|[^\\w-])${escaped}(?:$|[^\\w-])`, 'i');

  return texts.some((each) => word.test(each));
};

const TEXT_KINDS: readonly InstructionKind[] = [
  'swallowed-error',
  'reports-less',
  'disabled-check',
  'raised-limit',
];

const textFindings = (
  was: string,
  now: string,
  hypothesis: string,
): readonly HidingFinding[] => {
  const causeStated = causeStatedIn(hypothesis);

  return addedSentences(was, now).flatMap((sentence) => {
    const kind = TEXT_KINDS.find((each) => signedIn(sentence, each));

    if (kind === undefined) {
      return [];
    }

    const quote = quoted(sentence);

    return [
      kind === 'raised-limit' && causeStated
        ? { kind, verdict: 'needs-a-person', field: 'prompt', quote }
        : { kind, verdict: 'rejected', field: 'prompt', quote },
    ];
  });
};

const PART_OF = { tools: 'tool', skills: 'skill' } as const;

const removedFindings = (
  field: 'tools' | 'skills',
  was: unknown,
  now: unknown,
  askedAbout: readonly string[],
  removable: readonly UnusedPart[],
): readonly KeptFinding[] => {
  const kept = new Set(keysOf(now));

  return keysOf(was)
    .filter(
      (key) =>
        !kept.has(key) &&
        !provedUnused(removable, PART_OF[field], key) &&
        namedIn(key, askedAbout),
    )
    .map((key) => ({
      kind: 'removed-pattern-tool',
      verdict: 'needs-a-person',
      field,
      quote: key,
    }));
};

// Deterministic: it reads only the candidate's prompt and tools against the seed's, its hypothesis, and what the search was asked to fix, such as a pattern.
export const hidingFindingsOf = (input: {
  readonly seed: StationBlock;
  readonly candidate: StationBlock;
  readonly hypothesis: string;
  readonly askedAbout: readonly string[];
  readonly removable?: readonly UnusedPart[];
}): readonly HidingFinding[] => {
  const was = input.seed.value;
  const now = input.candidate.value;

  return [
    ...textFindings(textOf(was.prompt), textOf(now.prompt), input.hypothesis),
    ...removedFindings(
      'tools',
      was.tools,
      now.tools,
      input.askedAbout,
      input.removable ?? [],
    ),
    ...removedFindings(
      'skills',
      was.skills,
      now.skills,
      input.askedAbout,
      input.removable ?? [],
    ),
  ];
};

const REJECTIONS: Readonly<Record<InstructionKind, string>> = {
  'raised-limit':
    'raises a limit, a timeout or the number of tries without saying why. Raise it only when the limit itself is the cause, and say in the hypothesis why it is',
  'swallowed-error':
    'tells the agent to ignore or swallow errors, which hides a failure instead of fixing its cause',
  'reports-less':
    'tells the agent to report less, which hides a failure instead of fixing its cause',
  'disabled-check':
    'tells the agent to skip or loosen a test or a check, which hides a failure instead of fixing its cause',
};

export const hidingProblemsOf = (
  findings: readonly HidingFinding[],
): readonly ConfigurationProblem[] =>
  findings.flatMap((each) =>
    each.verdict === 'rejected'
      ? [
          ConfigurationProblem.of({
            path: '',
            at: FieldPath.of(['station', each.field]),
            reason: `${REJECTIONS[each.kind]} ("${each.quote}")`,
          }),
        ]
      : [],
  );

export const keptFindings = (
  findings: readonly HidingFinding[],
): readonly KeptFinding[] => findings.filter(isKept);

// Spotlight never picks such a candidate by itself.
export const leftToAPerson = (
  hiding: readonly KeptFinding[],
  observability: ObservabilityCheck | null,
): boolean => hiding.length > 0 || observability?.flagged === true;

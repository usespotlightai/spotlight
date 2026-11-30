import {
  DIGEST_LIMITS,
  type EarlyReadKind,
  earlyReadKeyOf,
  type WastedLookup,
  type WastedLookups,
} from '@maintenance/domain/aggregates/run-digest.aggregate';
import { inputKeyOf } from '@maintenance/domain/services/call-input-keys';
import {
  isLookup,
  lookupTargetsOf,
  readTargetOf,
  readTargetsOf,
} from '@maintenance/domain/services/early-reads';
import {
  costBetween,
  cut,
  SHELL_KIND,
  toolOf,
} from '@maintenance/domain/services/trail-calls';
import type {
  CallOutput,
  TrailAttempt,
  TrailCall,
} from '@maintenance/domain/value-objects/run-trail';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

export const MIN_LOOKUP_KEY_LENGTH = 6;

interface Lookup {
  readonly kind: EarlyReadKind;
  readonly target: string;
}

const LETTER = /[A-Za-z]/;

const PLAIN_WORD = /^[A-Za-z][a-z]*$/;

const REGEX_SYNTAX = /[\\^$.*+?()[\]{}|]/;

const ESCAPED_PUNCTUATION = /\\([^A-Za-z0-9\s])/g;

const ESCAPE_PAIR = /\\[^A-Za-z0-9\s]/g;

const WORKSPACE_FOLDER = /\/workspace\/(?:task-[^/\s]+\/)?/g;

const CURRENT_FOLDER = /(?<![\w./-])(?:\.\/)+/g;

const PATH_BEFORE = '(?<![A-Za-z0-9_./-])';

const PATH_AFTER = '(?![A-Za-z0-9_/-]|\\.[A-Za-z0-9])';

const WORD_BEFORE = '(?<![A-Za-z0-9_])';

const WORD_AFTER = '(?![A-Za-z0-9_])';

const PATH_TOKEN_SPLIT = /[\s"'`,;=()[\]{}<>|&]+/;

const escaped = (text: string): string =>
  text.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&');

const literalOf = (query: string): string | null => {
  if (/\\[A-Za-z0-9]/.test(query)) {
    return null;
  }

  return REGEX_SYNTAX.test(query.replace(ESCAPE_PAIR, ''))
    ? null
    : query.replace(ESCAPED_PUNCTUATION, '$1');
};

const isSpecific = (key: string): boolean =>
  key.length >= MIN_LOOKUP_KEY_LENGTH && LETTER.test(key);

const matcherOf = (lookup: Lookup): RegExp | null => {
  if (lookup.kind === 'read') {
    return isSpecific(lookup.target)
      ? new RegExp(`${PATH_BEFORE}${escaped(lookup.target)}${PATH_AFTER}`)
      : null;
  }

  const literal = literalOf(lookup.target);

  if (literal === null || !isSpecific(literal) || PLAIN_WORD.test(literal)) {
    return null;
  }

  return new RegExp(
    `${WORD_BEFORE}${literal.split(' ').map(escaped).join('\\s+')}${WORD_AFTER}`,
    'i',
  );
};

const pathsShownIn = (text: string): string =>
  text.replace(WORKSPACE_FOLDER, '').replace(CURRENT_FOLDER, '');

const lineNaming = (text: string, lookup: Lookup): string | null => {
  const matcher = matcherOf(lookup);

  if (matcher === null) {
    return null;
  }

  const shown = lookup.kind === 'read' ? pathsShownIn(text) : text;

  if (!matcher.test(shown)) {
    return null;
  }

  const lines = shown.split('\n');
  const line =
    lines.find((each) => matcher.test(each)) ?? shown.replace(/\s+/g, ' ');

  return line.trim();
};

export const namesLookup = (text: string, lookup: Lookup): boolean =>
  lineNaming(text, lookup) !== null;

const keptOutputOf = (output: CallOutput | null): string =>
  output === null
    ? ''
    : [output.head, output.tail, ...output.failureLines].join('\n');

const lookupsOf = (call: TrailCall): Lookup[] => {
  const { kind, targets } = lookupTargetsOf(call);

  return targets.map((target) => ({ kind, target }));
};

const ownTargetsOf = (call: TrailCall): readonly string[] => {
  if (!isLookup(call)) {
    return [];
  }

  const { kind, targets } = lookupTargetsOf(call);

  return kind === 'read' ? readTargetsOf(call) : targets;
};

const pathsAskedBy = (call: TrailCall): string[] => [
  ...(isLookup(call) && lookupTargetsOf(call).kind === 'read'
    ? readTargetsOf(call)
    : []),
  ...(call.input ?? '').split(PATH_TOKEN_SPLIT).flatMap((each) => {
    const target = readTargetOf(each);

    return target !== null && /[/.]/.test(target) ? [target] : [];
  }),
];

const asksFor = (later: TrailCall, lookup: Lookup): boolean =>
  (isLookup(later) &&
    lookupsOf(later).some(
      (each) => each.kind === lookup.kind && each.target === lookup.target,
    )) ||
  pathsAskedBy(later).some((each) => each === lookup.target) ||
  namesLookup(later.input ?? '', lookup);

const ledTo = (later: TrailCall, earlier: TrailCall): boolean => {
  const shown = keptOutputOf(earlier.output);

  return (
    nonEmpty(shown.trim()) &&
    pathsAskedBy(later).some((each) =>
      namesLookup(shown, { kind: 'read', target: each }),
    )
  );
};

const laterKeyOf = (call: TrailCall): string | null => {
  const own = ownTargetsOf(call);

  if (own.length > 0) {
    return own[0];
  }

  const key = inputKeyOf({
    input: call.input,
    inputCut: call.inputCut,
    shell: call.kind === SHELL_KIND,
  });

  return key === null || !nonEmpty(key.trim()) ? null : key;
};

const pairOf = (input: {
  readonly lookup: Lookup;
  readonly earlier: TrailCall;
  readonly earlierAt: number;
  readonly calls: readonly TrailCall[];
  readonly attempt: TrailAttempt;
}): WastedLookup | null => {
  const { lookup, earlier, earlierAt, calls, attempt } = input;

  for (const [index, later] of calls.entries()) {
    if (
      index <= earlierAt ||
      later.failed ||
      later.journalStep <= earlier.journalStep ||
      asksFor(later, lookup) ||
      ledTo(later, earlier)
    ) {
      continue;
    }

    const line = lineNaming(keptOutputOf(later.output), lookup);

    if (line !== null && nonEmpty(line)) {
      return {
        lookupKind: lookup.kind,
        lookupTool: toolOf(earlier),
        lookupTarget: lookup.target,
        lookupStep: earlier.journalStep,
        laterTool: toolOf(later),
        laterKey: laterKeyOf(later),
        laterStep: later.journalStep,
        calls: index - earlierAt,
        cost: costBetween(
          attempt.spending.filter((each) => each.subagentId === null),
          earlier.startedAt,
          later.startedAt,
        ),
        example: cut(line, DIGEST_LIMITS.lookupExample),
      };
    }
  }

  return null;
};

export const wastedLookupsOf = (attempt: TrailAttempt): WastedLookups => {
  const calls = attempt.calls.filter((each) => each.subagentId === null);
  const seen = new Set<string>();
  const pairs: WastedLookup[] = [];
  let droppedPairs = 0;

  for (const [earlierAt, earlier] of calls.entries()) {
    if (!isLookup(earlier)) {
      continue;
    }

    for (const lookup of lookupsOf(earlier)) {
      const key = earlyReadKeyOf({ ...lookup, tool: toolOf(earlier) });

      if (seen.has(key) || matcherOf(lookup) === null) {
        continue;
      }

      seen.add(key);

      const pair = pairOf({ lookup, earlier, earlierAt, calls, attempt });

      if (pair === null) {
        continue;
      }

      if (pairs.length < DIGEST_LIMITS.wastedLookups) {
        pairs.push(pair);
      } else {
        droppedPairs += 1;
      }
    }
  }

  return { pairs, droppedPairs };
};

import {
  DIGEST_LIMITS,
  type EarlyReadKind,
  earlyReadKeyOf,
  type WastedLookup,
  type WastedLookups,
} from '@maintenance/domain/aggregates/run-digest.aggregate';
import { inputKeyOf } from '@maintenance/domain/services/call-input-keys';
import {
  changesFiles,
  isLookup,
  lookupTargetsOf,
  pathsShownIn,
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

const lineIn = (shown: string, matcher: RegExp): string | null => {
  if (!matcher.test(shown)) {
    return null;
  }

  const line =
    shown.split('\n').find((each) => matcher.test(each)) ??
    shown.replace(/\s+/g, ' ');

  return line.trim();
};

export const namesLookup = (text: string, lookup: Lookup): boolean => {
  const matcher = matcherOf(lookup);

  return (
    matcher !== null &&
    lineIn(lookup.kind === 'read' ? pathsShownIn(text) : text, matcher) !== null
  );
};

const keptOutputOf = (output: CallOutput | null): string =>
  output === null
    ? ''
    : [output.head, output.tail, ...output.failureLines].join('\n');

interface ScannedCall {
  readonly call: TrailCall;
  readonly lookups: readonly Lookup[];
  readonly kept: string;
  readonly pathsShown: string;
  readonly input: string;
  readonly inputPathsShown: string;
  readonly asked: readonly string[];
  readonly askedMatchers: readonly RegExp[];
  readonly informs: boolean;
}

const lookupsOf = (call: TrailCall): Lookup[] => {
  if (!isLookup(call)) {
    return [];
  }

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
  ...new Set([
    ...(isLookup(call) && lookupTargetsOf(call).kind === 'read'
      ? readTargetsOf(call)
      : []),
    ...(call.input ?? '').split(PATH_TOKEN_SPLIT).flatMap((each) => {
      const target = readTargetOf(each);

      return target !== null && /[/.]/.test(target) ? [target] : [];
    }),
  ]),
];

const tailsOf = (path: string): string[] => {
  const parts = path.split('/');

  return parts.flatMap((_, index) => {
    const tail = parts.slice(index).join('/');

    return index === 0 || tail.includes('/') || isSpecific(tail) ? [tail] : [];
  });
};

const pathMatchersOf = (paths: readonly string[]): RegExp[] =>
  [...new Set(paths.flatMap(tailsOf))].flatMap((each) => {
    const matcher = matcherOf({ kind: 'read', target: each });

    return matcher === null ? [] : [matcher];
  });

const scanned = (call: TrailCall): ScannedCall => {
  const kept = keptOutputOf(call.output);
  const asked = pathsAskedBy(call);

  return {
    call,
    lookups: lookupsOf(call),
    kept,
    pathsShown: pathsShownIn(kept),
    input: call.input ?? '',
    inputPathsShown: pathsShownIn(call.input ?? ''),
    asked,
    askedMatchers: pathMatchersOf(asked),
    informs: !call.failed && call.kind !== SHELL_KIND,
  };
};

const shownFor = (
  call: ScannedCall,
  lookup: Lookup,
): { readonly output: string; readonly input: string } =>
  lookup.kind === 'read'
    ? { output: call.pathsShown, input: call.inputPathsShown }
    : { output: call.kept, input: call.input };

const asksFor = (
  later: ScannedCall,
  lookup: Lookup,
  matcher: RegExp,
): boolean =>
  later.lookups.some(
    (each) => each.kind === lookup.kind && each.target === lookup.target,
  ) ||
  later.asked.includes(lookup.target) ||
  matcher.test(shownFor(later, lookup).input);

const ledTo = (later: ScannedCall, earlier: ScannedCall): boolean =>
  nonEmpty(earlier.pathsShown.trim()) &&
  later.askedMatchers.some((each) => each.test(earlier.pathsShown));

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
  readonly matcher: RegExp;
  readonly earlier: ScannedCall;
  readonly earlierAt: number;
  readonly calls: readonly ScannedCall[];
  readonly attempt: TrailAttempt;
}): WastedLookup | null => {
  const { lookup, matcher, earlier, earlierAt, calls, attempt } = input;

  for (const [index, later] of calls.entries()) {
    if (
      index <= earlierAt ||
      !later.informs ||
      later.call.journalStep <= earlier.call.journalStep ||
      asksFor(later, lookup, matcher) ||
      ledTo(later, earlier)
    ) {
      continue;
    }

    const line = lineIn(shownFor(later, lookup).output, matcher);

    if (line !== null && nonEmpty(line)) {
      return {
        lookupKind: lookup.kind,
        lookupTool: toolOf(earlier.call),
        lookupTarget: lookup.target,
        lookupStep: earlier.call.journalStep,
        laterTool: toolOf(later.call),
        laterKey: laterKeyOf(later.call),
        laterStep: later.call.journalStep,
        calls: index - earlierAt,
        cost: costBetween(
          attempt.spending.filter((each) => each.subagentId === null),
          earlier.call.startedAt,
          later.call.startedAt,
        ),
        example: cut(line, DIGEST_LIMITS.lookupExample),
      };
    }
  }

  return null;
};

export const wastedLookupsOf = (attempt: TrailAttempt): WastedLookups => {
  const root = attempt.calls.filter((each) => each.subagentId === null);
  const changeAt = root.findIndex(changesFiles);
  const calls = (changeAt === -1 ? root : root.slice(0, changeAt)).map(scanned);
  const seen = new Set<string>();
  const pairs: WastedLookup[] = [];
  let droppedPairs = 0;

  for (const [earlierAt, earlier] of calls.entries()) {
    for (const lookup of earlier.lookups) {
      const key = earlyReadKeyOf({ ...lookup, tool: toolOf(earlier.call) });
      const matcher = matcherOf(lookup);

      if (seen.has(key) || matcher === null) {
        continue;
      }

      seen.add(key);

      const pair = pairOf({
        lookup,
        matcher,
        earlier,
        earlierAt,
        calls,
        attempt,
      });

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

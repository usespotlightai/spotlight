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
  type LookedUpCall,
  type Lookup,
  lookupsAlong,
  pathsShownIn,
  readTargetOf,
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
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

export const MIN_LOOKUP_KEY_LENGTH = 6;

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

const matcherOf = (lookup: {
  readonly kind: EarlyReadKind;
  readonly target: string;
}): RegExp | null => {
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

export const namesLookup = (
  text: string,
  lookup: { readonly kind: EarlyReadKind; readonly target: string },
): boolean => {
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
  readonly own: readonly string[];
  readonly kept: string;
  readonly pathsShown: string;
  readonly input: string;
  readonly inputPathsShown: string;
  readonly asked: readonly string[];
  readonly askedMatchers: readonly RegExp[];
  readonly shownFrom: readonly string[];
  readonly informs: boolean;
}

const pathsAskedBy = (looked: LookedUpCall): string[] => [
  ...new Set([
    ...looked.reads,
    ...(looked.call.input ?? '').split(PATH_TOKEN_SPLIT).flatMap((each) => {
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

// A shell call informs the agent as the tool it stands for does: cat, head and sed -n as Read, grep, rg and git grep as Grep, and ls, find and git ls-files as Glob. Any other program in the command keeps it from informing, because a test, a build, a diff or git status names what the agent already found.
const scanned = (looked: LookedUpCall): ScannedCall => {
  const { call } = looked;
  const kept = keptOutputOf(call.output);
  const asked = pathsAskedBy(looked);

  return {
    call,
    lookups: looked.lookups,
    own:
      call.kind === SHELL_KIND
        ? []
        : looked.reads.length > 0
          ? looked.reads
          : looked.lookups.map((each) => each.target),
    kept,
    pathsShown: pathsShownIn(kept),
    input: call.input ?? '',
    inputPathsShown: pathsShownIn(call.input ?? ''),
    asked,
    askedMatchers: pathMatchersOf(asked),
    shownFrom: looked.shownFrom ?? [],
    informs:
      !call.failed && (call.kind !== SHELL_KIND || looked.shownFrom !== null),
  };
};

const shownFor = (
  call: ScannedCall,
  lookup: Lookup,
): { readonly output: string; readonly input: string } =>
  lookup.kind === 'read'
    ? { output: call.pathsShown, input: call.inputPathsShown }
    : { output: call.kept, input: call.input };

// A shell command names a path from the folder it stands in, so a read of qa-tidepool/docs/a.md shows as docs/a.md from qa-tidepool.
const matchersFor = (
  call: ScannedCall,
  lookup: Lookup,
  matcher: RegExp,
): RegExp[] =>
  lookup.kind === 'read'
    ? [
        matcher,
        ...call.shownFrom.flatMap((folder) => {
          const relative = lookup.target.startsWith(`${folder}/`)
            ? matcherOf({
                kind: 'read',
                target: lookup.target.slice(folder.length + 1),
              })
            : null;

          return relative === null ? [] : [relative];
        }),
      ]
    : [matcher];

const asksFor = (
  later: ScannedCall,
  lookup: Lookup,
  matchers: readonly RegExp[],
): boolean =>
  later.lookups.some(
    (each) => earlyReadKeyOf(each) === earlyReadKeyOf(lookup),
  ) ||
  later.asked.includes(lookup.target) ||
  matchers.some((each) => each.test(shownFor(later, lookup).input));

const lineFor = (
  later: ScannedCall,
  lookup: Lookup,
  matchers: readonly RegExp[],
): string | null => {
  for (const each of matchers) {
    const line = lineIn(shownFor(later, lookup).output, each);

    if (line !== null) {
      return line;
    }
  }

  return null;
};

const fileNameOf = (path: string): string =>
  path.slice(path.lastIndexOf('/') + 1);

const ledTo = (later: ScannedCall, earlier: ScannedCall): boolean =>
  nonEmpty(earlier.pathsShown.trim()) &&
  later.askedMatchers.some((each) => each.test(earlier.pathsShown));

const laterKeyOf = (later: ScannedCall): string | null => {
  const { call } = later;
  const own = firstOf(later.own);

  if (own !== undefined) {
    return own;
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
      later.call.journalStep <= earlier.call.journalStep
    ) {
      continue;
    }

    // Every path the output could name the read by ends with the file's name, so an output without it is passed over before any matcher runs, and the matchers only run on the few calls that show the lookup.
    if (
      lookup.kind === 'read' &&
      !shownFor(later, lookup).output.includes(fileNameOf(lookup.target))
    ) {
      continue;
    }

    const matchers = matchersFor(later, lookup, matcher);
    const line = lineFor(later, lookup, matchers);

    if (
      line !== null &&
      nonEmpty(line) &&
      !asksFor(later, lookup, matchers) &&
      !ledTo(later, earlier)
    ) {
      return {
        lookupKind: lookup.kind,
        lookupTool: lookup.tool,
        lookupTarget: lookup.target,
        lookupStep: earlier.call.journalStep,
        laterTool: toolOf(later.call),
        laterKey: laterKeyOf(later),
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
  const calls = lookupsAlong(
    changeAt === -1 ? root : root.slice(0, changeAt),
  ).map(scanned);
  const seen = new Set<string>();
  const pairs: WastedLookup[] = [];
  let droppedPairs = 0;

  for (const [earlierAt, earlier] of calls.entries()) {
    for (const lookup of earlier.lookups) {
      const key = earlyReadKeyOf(lookup);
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

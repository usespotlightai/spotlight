import type { TrailOutput } from '@runs/application/contracts/run-journal.contract';
import { startOf } from '@shared-kernel/domain/cut';
import { endOf } from '@shared-kernel/domain/end-of';

export interface OutputCut {
  readonly limit: number;
  readonly head: number;
  readonly tail: number;
}

interface CutText {
  readonly head: string;
  readonly omittedLines: number;
  readonly tail: string;
}

export const TRAIL_CUT: OutputCut = { limit: 2_000, head: 300, tail: 1_600 };

export const FAILURE_LINES = {
  first: 50,
  last: 100,
  identities: 200,
  length: 300,
} as const;

const FAILURE_WORDS =
  /error|exception|fail|fatal|panic|denied|refused|not found|no such|cannot|could not|unable to|invalid|traceback|clippy|rspec|ERR!|●|›/i;

const FAILURE_CODES =
  /\bE[A-Z]{3,}\b|\b[A-Z]{1,4}\d{3,}\b|\bERR_[A-Z0-9_]+|\S:\d+:\d+: /;

const ESCAPE = String.fromCharCode(27);

const ANSI = new RegExp(`${ESCAPE}\\[[0-9;]*[A-Za-z]`, 'g');

const IDENTITY =
  /^(?:FAIL(?:ED)? +\S|ERROR \S|[A-Z]{1,4}\d{3,4} |● \S|--- FAIL: |test \S+ \.\.\. FAILED$|rspec \S|\(fail\) |\d+\) \[[^\]]+\] › |\d+:\d+ +error +)|<<< (?:FAILURE|ERROR)!$|^(?=.* FAILED$).* > .+ FAILED$|rust-clippy\/(?:(?!rust-clippy\/)\S)*#|^\S+:\d+(?::\d+)?: (?:[A-Z]{1,4}\d{3,4} |error: .+\[[a-z][\w-]*\]$)|^\S+\.go:\d+(?::\d+)?: .+\([a-z][\w-]*\)$/;

const isFailureLine = (line: string): boolean =>
  FAILURE_WORDS.test(line) || FAILURE_CODES.test(line);

const isIdentityLine = (line: string): boolean =>
  IDENTITY.test(line.replace(ANSI, '').trim());

const isHeader = (line: string): boolean =>
  isFailureLine(line) && line.trimEnd().endsWith(':');

const markOf = (lines: number): string =>
  `… ${lines} ${lines === 1 ? 'line' : 'lines'} omitted …`;

const cutOf = (text: string, cut: OutputCut): CutText => {
  if (text.length <= cut.limit) {
    return { head: text, omittedLines: 0, tail: '' };
  }

  const headBreak = text.lastIndexOf('\n', cut.head - 1);
  const restStart = headBreak >= 0 ? headBreak + 1 : cut.head;
  const tailBreak = text.indexOf('\n', text.length - cut.tail - 1);
  const tailStart = Math.max(
    restStart,
    tailBreak >= 0 && tailBreak + 1 < text.length
      ? tailBreak + 1
      : text.length - cut.tail,
  );

  return {
    head: startOf(text, headBreak >= 0 ? headBreak : cut.head),
    omittedLines: text.slice(restStart, tailStart).split('\n').length - 1 || 1,
    tail: endOf(text, text.length - tailStart),
  };
};

export const headAndTail = (text: string, cut: OutputCut): string => {
  const parts = cutOf(text, cut);

  return parts.omittedLines === 0
    ? parts.head
    : `${parts.head}\n${markOf(parts.omittedLines)}\n${parts.tail}`;
};

const windowOf = <T>(found: readonly T[]): readonly T[] =>
  found.length <= FAILURE_LINES.first + FAILURE_LINES.last
    ? found
    : [
        ...found.slice(0, FAILURE_LINES.first),
        ...found.slice(-FAILURE_LINES.last),
      ];

const followerOf = (lines: readonly string[], at: number): number | null => {
  for (let next = at + 1; next < lines.length; next += 1) {
    if ((lines[next] ?? '').trim().length > 0) {
      return next;
    }
  }

  return null;
};

export const failureLinesOf = (text: string): string[] => {
  const lines = text.split('\n');
  const candidates = lines.flatMap((line, at) => {
    if (!isFailureLine(line)) {
      return [];
    }

    const follower = isHeader(line) ? followerOf(lines, at) : null;

    return follower === null ? [at] : [at, follower];
  });
  const seen = new Set<string>();
  const identities = lines
    .flatMap((line, at) => {
      if (!isIdentityLine(line) || seen.has(line.trim())) {
        return [];
      }

      seen.add(line.trim());

      return [at];
    })
    .slice(0, FAILURE_LINES.identities);
  const kept = [...new Set([...windowOf(candidates), ...identities])].sort(
    (a, b) => a - b,
  );

  return kept.map((at) => startOf(lines[at] ?? '', FAILURE_LINES.length));
};

export const trailOutputOf = (text: string): TrailOutput => ({
  ...cutOf(text, TRAIL_CUT),
  failureLines: failureLinesOf(text),
});

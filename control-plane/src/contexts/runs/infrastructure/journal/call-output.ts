import type { TrailOutput } from '@runs/application/contracts/run-journal.contract';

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

export const FAILURE_LINES = { first: 50, last: 100, length: 300 } as const;

const FAILURE_WORDS =
  /error|exception|fail|fatal|panic|denied|refused|not found|no such|cannot|could not|unable to|invalid|traceback|clippy|rspec|ERR!|●|›/i;

const FAILURE_CODES =
  /\bE[A-Z]{3,}\b|\b[A-Z]{1,4}\d{3,}\b|\bERR_[A-Z0-9_]+|\S:\d+:\d+: /;

const isFailureLine = (line: string): boolean =>
  FAILURE_WORDS.test(line) || FAILURE_CODES.test(line);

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
    head: text.slice(0, headBreak >= 0 ? headBreak : cut.head),
    omittedLines: text.slice(restStart, tailStart).split('\n').length - 1 || 1,
    tail: text.slice(tailStart),
  };
};

export const headAndTail = (text: string, cut: OutputCut): string => {
  const parts = cutOf(text, cut);

  return parts.omittedLines === 0
    ? parts.head
    : `${parts.head}\n${markOf(parts.omittedLines)}\n${parts.tail}`;
};

export const failureLinesOf = (text: string): string[] => {
  const found = text
    .split('\n')
    .filter(isFailureLine)
    .map((each) => each.slice(0, FAILURE_LINES.length));

  return found.length <= FAILURE_LINES.first + FAILURE_LINES.last
    ? found
    : [
        ...found.slice(0, FAILURE_LINES.first),
        ...found.slice(-FAILURE_LINES.last),
      ];
};

export const trailOutputOf = (text: string): TrailOutput => ({
  ...cutOf(text, TRAIL_CUT),
  failureLines: failureLinesOf(text),
});

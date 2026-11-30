export interface OutputCut {
  readonly limit: number;
  readonly head: number;
  readonly tail: number;
}

export interface CallOutputTrail {
  readonly output: string;
  readonly failureLines: readonly string[];
}

export const TRAIL_CUT: OutputCut = { limit: 2_000, head: 300, tail: 1_600 };

export const FAILURE_LINES = { first: 20, last: 40, length: 300 } as const;

export const FAILURE_LINE =
  /error|exception|fail|fatal|panic|denied|refused|not found|ERR!|\bE[A-Z]{3,}\b|\b[A-Z]{1,4}\d{3,}\b|^\s*●/i;

const OMITTED_MARK = /^… \d+ lines? omitted …$/;

export const isOmittedMark = (line: string): boolean =>
  OMITTED_MARK.test(line.trim());

const markOf = (lines: number): string =>
  `… ${lines} ${lines === 1 ? 'line' : 'lines'} omitted …`;

export const headAndTail = (text: string, cut: OutputCut): string => {
  if (text.length <= cut.limit) {
    return text;
  }

  const headLine = text.lastIndexOf('\n', cut.head - 1);
  const headEnd = headLine >= 0 ? headLine + 1 : cut.head;
  const head =
    headLine >= 0 ? text.slice(0, headEnd) : `${text.slice(0, headEnd)}\n`;
  const fromLine = text.indexOf('\n', text.length - cut.tail - 1);
  const tailStart = Math.max(
    headEnd,
    fromLine >= 0 && fromLine + 1 < text.length
      ? fromLine + 1
      : text.length - cut.tail,
  );
  const omitted = text.slice(headEnd, tailStart).split('\n').length - 1 || 1;

  return `${head}${markOf(omitted)}\n${text.slice(tailStart)}`;
};

export const failureLinesOf = (text: string): string[] => {
  const found = text
    .split('\n')
    .filter((each) => FAILURE_LINE.test(each))
    .map((each) => each.slice(0, FAILURE_LINES.length));

  return found.length <= FAILURE_LINES.first + FAILURE_LINES.last
    ? found
    : [
        ...found.slice(0, FAILURE_LINES.first),
        ...found.slice(-FAILURE_LINES.last),
      ];
};

export const callOutputTrailOf = (text: string): CallOutputTrail => ({
  output: headAndTail(text, TRAIL_CUT),
  failureLines: failureLinesOf(text),
});

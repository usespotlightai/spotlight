import type { HclListItem, HclSpan } from '@platform/hcl/hcl.parse';
import { itemAt } from '@shared-kernel/domain/item-at';

interface Listed {
  readonly text: string;
  // Of the item it was before; null for a new one.
  readonly was: number | null;
}

// The lines of one item, with the comments on them and above them.
interface Lines {
  readonly text: string;
  // Of the item, in the text.
  readonly item: HclSpan;
}

// A comment that stays while the item it stood at makes way for another one.
export interface MovedComment {
  readonly comment: string;
  readonly was: string;
  readonly now: string;
}

// The spaces right in front of the end.
const spacesBehind = (text: string): string => {
  let at = text.length;

  while (at > 0 && ' \t'.includes(text.charAt(at - 1))) {
    at -= 1;
  }

  return text.slice(at);
};

// The comments are in their order, and none is in another.
const commentIn = (
  comments: readonly HclSpan[],
  { start, end }: HclSpan,
): boolean => {
  let low = 0;
  let high = comments.length;

  while (low < high) {
    const middle = (low + high) >> 1;

    if (comments[middle].end > start) {
      high = middle;
    } else {
      low = middle + 1;
    }
  }

  return low < comments.length && comments[low].start < end;
};

const SPACE = '(?:[ \\t]|/\\*(?:(?!\\*/)[^\\n])*\\*/)*';

// Behind the item on its line: a comma, comments, and nothing else.
const REST = new RegExp(`^${SPACE}((?:,${SPACE})?)(?:(?:#|//)[^\\n]*)?\\r?$`);

/**
 * The list with other items and every comment of it. Null when that takes more than moving, adding and removing whole
 * lines, or when an item with a comment goes away.
 */
export const listWithComments = (
  text: string,
  list: {
    readonly span: HclSpan;
    readonly items: readonly HclListItem[];
    readonly comments: readonly HclSpan[];
  },
  wanted: readonly Listed[],
  eol: string,
): {
  readonly text: string;
  readonly moved: readonly MovedComment[];
} | null => {
  const { span, items, comments } = list;
  const first = text.indexOf('\n', span.start) + 1;
  const closing = text.lastIndexOf('\n', span.end - 1) + 1;

  if (
    first === 0 ||
    first > closing ||
    itemAt(items, 0) === undefined ||
    items[0].span.start < first
  ) {
    return null;
  }

  const lines: Lines[] = [];
  let at = first;

  for (const { span: item } of items) {
    const end = text.indexOf('\n', item.end) + 1;
    const rest = REST.exec(text.slice(item.end, end - 1));

    if (
      item.start < at ||
      end === 0 ||
      end > closing ||
      !rest ||
      (rest[1] === '' && lines.length < items.length - 1)
    ) {
      return null;
    }

    const own = text.slice(at, end);
    const before = item.start - at;
    const length = item.end - item.start;

    lines.push({
      text:
        rest[1] === ''
          ? `${own.slice(0, before + length)},${own.slice(before + length)}`
          : own,
      item: { start: before, end: before + length },
    });
    at = end;
  }

  const stays = new Set(wanted.map((each) => each.was));
  const isLost = items.some((_item, place) => {
    const start = place === 0 ? first : lineEnd(text, items[place - 1].span);

    return (
      !stays.has(place) &&
      commentIn(comments, { start, end: lineEnd(text, items[place].span) })
    );
  });

  // Of an item that another one takes the place of.
  const isInside = wanted.some(({ text: value, was }) => {
    const before = was === null ? null : items[was];

    return (
      before && before.sourceText !== value && commentIn(comments, before.span)
    );
  });

  if (isLost || isInside) {
    return null;
  }

  const [{ text: model, item }] = lines;
  const indent = spacesBehind(model.slice(0, item.start));
  const moved = wanted.flatMap(({ text: value, was }) => {
    if (was === null || items[was].sourceText === value) {
      return [];
    }

    const start = was === 0 ? first : lineEnd(text, items[was - 1].span);
    const end = lineEnd(text, items[was].span);

    return comments
      .filter((each) => each.start >= start && each.end <= end)
      .map((each) => ({
        // A line comment goes to the end of its line.
        comment: text.slice(each.start, each.end).trimEnd(),
        was: items[was].sourceText,
        now: value,
      }));
  });
  const rewritten = [
    text.slice(span.start, first),
    ...wanted.map(({ text: value, was }) => {
      const kept = was === null ? null : lines[was];

      return kept
        ? `${kept.text.slice(0, kept.item.start)}${value}${kept.text.slice(kept.item.end)}`
        : `${indent}${value},${eol}`;
    }),
    text.slice(at, span.end),
  ].join('');

  return { text: rewritten, moved };
};

const lineEnd = (text: string, { end }: HclSpan): number =>
  text.indexOf('\n', end) + 1;

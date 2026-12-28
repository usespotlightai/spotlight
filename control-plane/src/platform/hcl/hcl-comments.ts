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
): string | null => {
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
  const indent = /[ \t]*$/.exec(model.slice(0, item.start))?.[0] ?? '';

  return [
    text.slice(span.start, first),
    ...wanted.map(({ text: value, was }) => {
      const kept = was === null ? null : lines[was];

      return kept
        ? `${kept.text.slice(0, kept.item.start)}${value}${kept.text.slice(kept.item.end)}`
        : `${indent}${value},${eol}`;
    }),
    text.slice(at, span.end),
  ].join('');
};

const lineEnd = (text: string, { end }: HclSpan): number =>
  text.indexOf('\n', end) + 1;

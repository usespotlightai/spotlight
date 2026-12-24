import { marked, Tokenizer } from 'marked';
import TurndownService from 'turndown';
import { gfm } from 'turndown-plugin-gfm';

// Tested only up to the last ">", so a tag with attributes ends there at the latest and its end need not be looked for.
const TAG =
  /<\/?(?:a|b|blockquote|br|code|del|details|div|em|h[1-6]|hr|i|img|kbd|li|ol|p|picture|pre|s|source|strong|sub|summary|sup|table|tbody|td|th|thead|tr|ul)(?:\s|\/?>)/i;

const NESTED = '    ';

const placesIn = new WeakMap<ParentNode, ReadonlyMap<Element, number>>();

const placeOf = (list: ParentNode, item: Element): number => {
  const known = placesIn.get(list);
  const places =
    known ?? new Map(Array.from(list.children).map((each, at) => [each, at]));

  if (!known) {
    placesIn.set(list, places);
  }

  return places.get(item) ?? 0;
};

// Holds the whole text while it is converted. Turndown treats it as a block, and the parser lets nothing close it but its own end tag.
const WHOLE = 'canvas';

const ANOTHER_WHOLE = /(<\/?)(?=canvas[\s/>])/gi;

const MOST_NESTED = 200;

const OPENED_OR_CLOSED = /<(\/?)([a-z][a-z0-9]*)/gi;

// Tags that need no end tag, or that a drawing closes in themselves, so many of them in a row are not nested.
const ENDS_ITSELF = new Set(
  'br hr img input source p li td th tr thead tbody tfoot path circle ellipse line polygon polyline rect use stop'.split(
    ' ',
  ),
);

const isNestedTooDeeply = (html: string): boolean => {
  const open = new Map<string, number>();
  let nested = 0;

  for (const [, closes, name = ''] of html.matchAll(OPENED_OR_CLOSED)) {
    const tag = name.toLowerCase();
    const count = open.get(tag) ?? 0;

    if (ENDS_ITSELF.has(tag) || (closes === '/' && count === 0)) {
      continue;
    }

    const step = closes === '/' ? -1 : 1;

    open.set(tag, count + step);
    nested += step;

    if (nested > MOST_NESTED) {
      return true;
    }
  }

  return false;
};

// Marked looks through a run of spaces again from each of them. More than this many say nothing more to a reader.
const MANY_SPACES = / {500,}/g;

const SPACES_KEPT = ' '.repeat(500);

// Marked looks for the end of an emphasis up to the end of its paragraph, from each start. In a paragraph longer than this, an emphasis longer than this keeps its signs, and so do those after the first 1,000.
const LONGEST_EMPHASIS = 2_000;

const MOST_EMPHASES = 1_000;

const BEFORE_IT = 100;

// Marked reads ahead to the end of the paragraph for plain text and for mail addresses too, from each sign in it.
const LONGEST_PIECE = 1_000;

const WEB_ADDRESS = /^(?:https?:|ftp:|www\.)/i;

// Ends before a space, so that no address is cut in two.
const pieceOf = (src: string): string => {
  const space =
    src.length > LONGEST_PIECE ? src.lastIndexOf(' ', LONGEST_PIECE) : -1;

  return src.slice(0, space > 0 ? space : LONGEST_PIECE);
};

class NearTokenizer extends Tokenizer {
  private started = 0;

  override emStrong(src: string, masked: string, before?: string) {
    const near = /^[*_]/.test(src) ? this.near(src, masked) : null;

    return near ? super.emStrong(...near, before) : undefined;
  }

  override del(src: string, masked: string, before?: string) {
    const near = src.startsWith('~') ? this.near(src, masked) : null;

    return near ? super.del(...near, before) : undefined;
  }

  // Marked puts pieces of text that follow each other together again.
  override inlineText(src: string) {
    return super.inlineText(pieceOf(src));
  }

  override url(src: string) {
    return super.url(WEB_ADDRESS.test(src) ? src : src.slice(0, LONGEST_PIECE));
  }

  private near(src: string, masked: string): [string, string] | null {
    if (masked.length <= LONGEST_EMPHASIS) {
      return [src, masked];
    }

    this.started += 1;

    if (this.started > MOST_EMPHASES) {
      return null;
    }

    const start = masked.length - src.length;

    return [
      src.slice(0, LONGEST_EMPHASIS),
      masked.slice(Math.max(0, start - BEFORE_IT), start + LONGEST_EMPHASIS),
    ];
  }
}

let converted = '';

const turndown = new TurndownService({
  headingStyle: 'atx',
  codeBlockStyle: 'fenced',
  bulletListMarker: '-',
})
  .use(gfm)
  .remove(['script', 'style'])
  .addRule('whole', {
    filter: WHOLE,
    replacement: (content) => {
      converted = content;

      return '';
    },
  })
  .addRule('summary', {
    filter: 'summary',
    replacement: (content) => `\n\n**${content.trim()}**\n\n`,
  })
  .addRule('details', {
    filter: 'details',
    replacement: (content) => `\n\n${content}\n\n`,
  })
  .addRule('blockquote', {
    filter: 'blockquote',
    replacement: (content) => {
      const quoted = content.trim();

      return quoted.includes('\n')
        ? `\n\n${quoted}\n\n`
        : `\n\n> ${quoted}\n\n`;
    },
  })
  .addRule('listItem', {
    filter: 'li',
    replacement: (content, node) => {
      const list = node.parentElement;
      const marker =
        list?.nodeName === 'OL'
          ? `${Number(list.getAttribute('start') ?? 1) + placeOf(list, node)}.`
          : '-';
      const item = content
        .replace(/^\n+/, '')
        .replace(/(?<!\n)\n+$/, '\n')
        .replace(/\n/g, `\n${NESTED}`);

      return `${marker} ${item}${node.nextSibling && !item.endsWith('\n') ? '\n' : ''}`;
    },
  });

export const holdsHtml = (text: string): boolean =>
  text.includes('<!--') || TAG.test(text.slice(0, text.lastIndexOf('>') + 1));

// The rule for the whole text takes its Markdown before Turndown trims it, since that needs seconds for a text with many blank characters.
export const markdownFromHtml = (text: string): string => {
  const html = marked.parse(text.replace(MANY_SPACES, SPACES_KEPT), {
    async: false,
    breaks: true,
    gfm: true,
    tokenizer: new NearTokenizer(),
  });

  if (isNestedTooDeeply(html)) {
    throw new Error(`is nested more than ${MOST_NESTED} levels deep`);
  }

  converted = '';
  turndown.turndown(`<${WHOLE}>${html.replace(ANOTHER_WHOLE, '$1x-')}`);

  return converted.replace(/^[\t\r\n]+/, '').trimEnd();
};

import { marked } from 'marked';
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

const turndown = new TurndownService({
  headingStyle: 'atx',
  codeBlockStyle: 'fenced',
  bulletListMarker: '-',
})
  .use(gfm)
  .remove(['script', 'style'])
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
        .replace(/\n+$/, '\n')
        .replace(/\n/g, `\n${NESTED}`);

      return `${marker} ${item}${node.nextSibling && !item.endsWith('\n') ? '\n' : ''}`;
    },
  });

export const holdsHtml = (text: string): boolean =>
  text.includes('<!--') || TAG.test(text.slice(0, text.lastIndexOf('>') + 1));

export const markdownFromHtml = (text: string): string =>
  turndown.turndown(
    marked.parse(text, { async: false, breaks: true, gfm: true }),
  );

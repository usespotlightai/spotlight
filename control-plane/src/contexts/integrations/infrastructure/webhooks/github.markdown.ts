import { marked } from 'marked';
import TurndownService from 'turndown';
import { gfm } from 'turndown-plugin-gfm';

const HTML =
  /<!--|<\/?(a|b|blockquote|br|code|del|details|div|em|h[1-6]|hr|i|img|kbd|li|ol|p|picture|pre|s|source|strong|sub|summary|sup|table|tbody|td|th|thead|tr|ul)(\s[^>]*)?\/?>/i;

const NESTED = '    ';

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
          ? `${Number(list.getAttribute('start') ?? 1) + Array.from(list.children).indexOf(node)}.`
          : '-';
      const item = content
        .replace(/^\n+/, '')
        .replace(/\n+$/, '\n')
        .replace(/\n/g, `\n${NESTED}`);

      return `${marker} ${item}${node.nextSibling && !item.endsWith('\n') ? '\n' : ''}`;
    },
  });

export const githubMarkdown = (text: string): string =>
  HTML.test(text)
    ? turndown.turndown(
        marked.parse(text, { async: false, breaks: true, gfm: true }),
      )
    : text;

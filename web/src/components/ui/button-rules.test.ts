import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = 'src';

const SHAPED = ['Button', 'ButtonLink', 'DecisionButton'];

const SHAPE = /^-?(rounded-|h-\d|h-\[|px-\d|px-\[|text-xs$|text-sm$|text-\[|shadow-)/;

const TAG_SHAPE = /^-?(rounded-|h-\d|h-\[|p[xylr]?-\d|p[xylr]?-\[|text-xs$|text-sm$|text-\[|font-)/;

const UI = join(ROOT, 'components', 'ui');

const outsideUi = (): string[] =>
  readdirSync(ROOT, { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.tsx?$/.test(file))
    .map((file) => join(ROOT, file))
    .filter((file) => !file.startsWith(UI));

const components = (): string[] =>
  outsideUi().filter(
    (file) => file.endsWith('.tsx') && !/\.(test|stories)\.tsx$/.test(file),
  );

const tagEnd = (text: string, start: number): number => {
  let depth = 0;
  let quote: string | null = null;

  for (let at = start; at < text.length; at++) {
    const char = text[at];

    if (quote !== null) {
      if (char === quote) {
        quote = null;
      }
    } else if (char === '"' || char === "'" || char === '`') {
      quote = char;
    } else if (char === '{') {
      depth++;
    } else if (char === '}') {
      depth--;
    } else if (char === '>' && depth === 0) {
      return at;
    }
  }

  return text.length;
};

const utility = (token: string) => token.split(':').at(-1) ?? token;

const classTokens = (tag: string): string[] => {
  const attribute = /\bclassName=(\{[\s\S]*\}|"[^"]*"|'[^']*')/.exec(tag);

  if (!attribute) {
    return [];
  }

  const literals = attribute[1].match(/"[^"]*"|'[^']*'|`[^`]*`/g) ?? [];

  return literals.flatMap((literal) =>
    literal.slice(1, -1).split(/\s+/).filter(Boolean),
  );
};

const offences = (names: readonly string[], shape: RegExp): string[] =>
  components().flatMap((file) => {
      const text = readFileSync(file, 'utf8');
      const opening = new RegExp(`<(${names.join('|')})\\b`, 'g');

      return [...text.matchAll(opening)].flatMap((match) => {
        const tag = text.slice(match.index, tagEnd(text, match.index + 1));
        const bad = classTokens(tag).filter((token) =>
          shape.test(utility(token)),
        );
        const line = text.slice(0, match.index).split('\n').length;

        return bad.length > 0
          ? [`${file}:${line} <${match[1]}> ${bad.join(' ')}`]
          : [];
      });
    });

describe('button rules', () => {
  it('leaves height, padding, rounding, font size and shadow to the button size', () => {
    expect(offences(SHAPED, SHAPE)).toEqual([]);
  });

  it('leaves padding, height, rounding and font to the tag size', () => {
    expect(offences(['Tag'], TAG_SHAPE)).toEqual([]);
  });

  it('keeps buttonVariants inside components/ui', () => {
    const importers = outsideUi().filter((file) =>
      readFileSync(file, 'utf8').includes('buttonVariants'),
    );

    expect(importers).toEqual([]);
  });
});

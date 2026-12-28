import { mayBeReadElsewhere } from '@platform/hcl/hcl-readers';
import { HclSyntaxError, parsedHcl } from '@platform/hcl/hcl.parse';
import { HclNode } from '@platform/hcl/hcl.tree';
import { describe, expect, it, vi } from 'vitest';

const nested = (open: string, close: string, levels: number): string =>
  `${open.repeat(levels)}1${close.repeat(levels)}`;

// What a customer's file can nest, each in a file that is as long as it is deep.
const SHAPES: Readonly<Record<string, (levels: number) => string>> = {
  objects: (levels) => `a = ${nested('{ a = ', ' }', levels)}\n`,
  'objects in many lines': (levels) =>
    `a = ${nested('{\n a = ', '\n}', levels)}\n`,
  lists: (levels) => `a = ${nested('[', ']', levels)}\n`,
  'lists of what Terraform works out': (levels) =>
    `a = ${nested('[x.y, ', ']', levels)}\n`,
  brackets: (levels) => `a = ${nested('(', ')', levels)}\n`,
  blocks: (levels) => `${'b {\n # c\n'.repeat(levels)}${'}\n'.repeat(levels)}`,
  calls: (levels) => `a = ${nested('file(', ')', levels)}\n`,
  'a sum': (levels) => `a = 1${' + 1'.repeat(levels)}\n`,
  templates: (levels) => `a = ${nested('"${[', ']}"', levels)}\n`,
};

// How often the parts of a part of the file are looked at.
const stepsOf = async (read: () => Promise<unknown>): Promise<number> => {
  const looks = vi.spyOn(HclNode.prototype, 'children', 'get');

  try {
    await read();

    return looks.mock.calls.length;
  } finally {
    looks.mockRestore();
  }
};

const readersOf = (content: string) =>
  mayBeReadElsewhere({
    target: 'a.md',
    isMade: false,
    own: { path: 'main.tf', start: 0, end: 0 },
    files: [{ path: 'main.tf', content }],
    repository: [],
  });

describe('a text that the grammar misreads', () => {
  it.each([
    [String.raw`" a b "`, ' a b '],
    [String.raw`" \" # \\ "`, ' " # \\ '],
    ['" " # " "', ' '],
    ['" " /* " */', ' '],
    ['[" }", " ]"]', [' }', ' ]']],
  ])('is read whole: %s', async (written, value) => {
    const { attributes } = await parsedHcl(`a = ${written}\nb = " "\n`);

    expect(attributes.map((each) => each.read)).toEqual([
      { kind: 'literal', value },
      { kind: 'literal', value: ' ' },
    ]);
  });
});

describe('a file that is nested deeply', () => {
  it.each(Object.keys(SHAPES))(
    'takes twice the steps for twice the %s, and not more',
    async (name) => {
      for (const read of [parsedHcl, readersOf]) {
        const [some, twice] = [
          await stepsOf(() => read(SHAPES[name](30))),
          await stepsOf(() => read(SHAPES[name](60))),
        ];

        expect(some).toBeGreaterThan(30);
        expect(twice).toBeLessThan(2.1 * some);
      }
    },
  );

  it.each(Object.keys(SHAPES))(
    'is refused with too many %s, instead of stopping the server',
    async (name) => {
      await expect(parsedHcl(SHAPES[name](2_000))).rejects.toThrow(
        HclSyntaxError,
      );
    },
  );
});

describe('a heredoc with very many lines', () => {
  const MANY = 130_000;

  it('is read', async () => {
    const { attributes } = await parsedHcl(
      `a = <<-EOT\n${'  b\n'.repeat(MANY)}EOT\n`,
    );

    expect(attributes[0]?.read).toEqual({
      kind: 'literal',
      value: 'b\n'.repeat(MANY),
    });
  }, 30_000);
});

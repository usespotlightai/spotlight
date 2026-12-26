// Reads a Terraform module as Terraform does, as far as Spotlight writes one: blocks, texts, heredocs, lists, objects,
// file() and references. It throws at anything else. It is not the parser that Spotlight edits a team's config with.
export interface ModuleFile {
  readonly path: string;
  readonly content: string;
}

type Written =
  | { readonly is: 'value'; readonly value: string | number | boolean | null }
  | { readonly is: 'list'; readonly items: readonly Written[] }
  | {
      readonly is: 'object';
      readonly entries: readonly (readonly [string, Written])[];
    }
  | { readonly is: 'file'; readonly path: Written }
  | { readonly is: 'text'; readonly parts: readonly Written[] }
  | { readonly is: 'reference'; readonly to: readonly string[] };

export interface WrittenBlock {
  readonly type: string;
  readonly labels: readonly string[];
  readonly attributes: readonly (readonly [string, Written])[];
  readonly blocks: readonly WrittenBlock[];
}

const NAME = /[A-Za-z_][A-Za-z0-9_-]*/y;
const NUMBER = /-?\d+(\.\d+)?([eE][+-]?\d+)?/y;
const HEREDOC = /<<([A-Z0-9]+)\n/y;
const ESCAPED: Readonly<Record<string, string>> = {
  n: '\n',
  r: '\r',
  t: '\t',
  '"': '"',
  '\\': '\\',
};

const textOf = (value: string): Written => ({ is: 'value', value });

class Reader {
  #at = 0;

  constructor(private readonly text: string) {}

  body(closed: boolean): Omit<WrittenBlock, 'type' | 'labels'> {
    const attributes: (readonly [string, Written])[] = [];
    const blocks: WrittenBlock[] = [];

    for (;;) {
      this.space();

      if (closed ? this.takes('}') : this.#at === this.text.length) {
        const names = attributes.map(([name]) => name);

        if (new Set(names).size !== names.length) {
          throw this.wrong('an attribute is written twice before');
        }

        return { attributes, blocks };
      }

      const name = this.matching(NAME)[0];
      const labels: string[] = [];

      this.gap();

      if (this.takes('=')) {
        this.gap();
        attributes.push([name, this.value()]);
        this.gap();
        this.needs('\n');
        continue;
      }

      while (!this.takes('{')) {
        this.needs('"');
        labels.push(this.plain(this.quoted()));
        this.gap();
      }

      blocks.push({ type: name, labels, ...this.body(true) });
    }
  }

  private value(): Written {
    if (this.takes('"')) {
      return this.quoted();
    }
    if (this.text.startsWith('<<', this.#at)) {
      return this.heredoc();
    }
    if (this.takes('[')) {
      const items: Written[] = [];

      for (;;) {
        this.space();

        if (this.takes(']')) {
          return { is: 'list', items };
        }

        items.push(this.value());
        this.space();

        if (!this.takes(',') && this.text[this.#at] !== ']') {
          throw this.wrong('a list goes on without a comma');
        }
      }
    }
    if (this.takes('{')) {
      return this.object();
    }
    if (/[-\d]/.test(this.text[this.#at])) {
      return { is: 'value', value: Number(this.matching(NUMBER)[0]) };
    }

    const name = this.matching(NAME)[0];

    switch (name) {
      case 'true':
      case 'false':
        return { is: 'value', value: name === 'true' };
      case 'null':
        return { is: 'value', value: null };
      case 'file': {
        this.needs('("');

        const path = this.quoted();

        this.needs(')');

        return { is: 'file', path };
      }
      default:
        return this.reference(name);
    }
  }

  private object(): Written {
    const entries: (readonly [string, Written])[] = [];

    for (;;) {
      this.space();

      if (this.takes('}')) {
        const keys = entries.map(([key]) => key);

        if (new Set(keys).size !== keys.length) {
          throw this.wrong('an object has a key twice before');
        }

        return { is: 'object', entries };
      }

      const key = this.takes('"')
        ? this.plain(this.quoted())
        : this.matching(NAME)[0];

      this.gap();
      this.needs('=');
      this.gap();
      entries.push([key, this.value()]);
      this.gap();
      this.needs('\n');
    }
  }

  private reference(first: string): Written {
    const to = [first];

    for (;;) {
      if (this.takes('.')) {
        to.push(this.matching(/[A-Za-z0-9_-]+/y)[0]);
      } else if (this.takes('["')) {
        to.push(this.plain(this.quoted()));
        this.needs(']');
      } else {
        return { is: 'reference', to };
      }
    }
  }

  // Up to the closing quote; the opening one is taken.
  private quoted(): Written {
    const parts: Written[] = [];
    let text = '';

    for (;;) {
      if (this.takes('"')) {
        return parts.length === 0
          ? textOf(text)
          : { is: 'text', parts: [...parts, textOf(text)] };
      }
      if (this.takes('$${')) {
        text += '${';
      } else if (this.takes('%%{')) {
        text += '%{';
      } else if (this.takes('${')) {
        parts.push(textOf(text), this.value());
        text = '';
        this.needs('}');
      } else if (this.takes('\\')) {
        const escape = this.take();

        if (escape === 'u') {
          text += String.fromCharCode(
            Number.parseInt(this.matching(/[0-9a-f]{4}/y)[0], 16),
          );
        } else if (escape in ESCAPED) {
          text += ESCAPED[escape];
        } else {
          throw this.wrong('an unknown escape');
        }
      } else if (this.takes('\n') || this.takes('%{')) {
        throw this.wrong('a text breaks off');
      } else {
        text += this.take();
      }
    }
  }

  private heredoc(): Written {
    const [, marker] = this.matching(HEREDOC);
    const lines: string[] = [];

    for (;;) {
      const end = this.text.indexOf('\n', this.#at);

      if (end < 0) {
        throw this.wrong('a heredoc does not end');
      }

      const line = this.text.slice(this.#at, end);

      if (line.trim() === marker) {
        this.#at = end;

        const raw = lines.map((each) => `${each}\n`).join('');

        if (/(?<!\$)\$\{|(?<!%)%\{/.test(raw)) {
          throw this.wrong('a heredoc refers to something');
        }

        return textOf(raw.replaceAll('$${', '${').replaceAll('%%{', '%{'));
      }

      lines.push(line);
      this.#at = end + 1;
    }
  }

  private plain(written: Written): string {
    if (written.is !== 'value' || typeof written.value !== 'string') {
      throw this.wrong('a name is no plain text');
    }

    return written.value;
  }

  private take(): string {
    if (this.#at >= this.text.length) {
      throw this.wrong('it ends');
    }

    this.#at += 1;

    return this.text[this.#at - 1];
  }

  private takes(wanted: string): boolean {
    const found = this.text.startsWith(wanted, this.#at);

    this.#at += found ? wanted.length : 0;

    return found;
  }

  private needs(wanted: string): void {
    if (!this.takes(wanted)) {
      throw this.wrong(`no ${JSON.stringify(wanted)}`);
    }
  }

  private matching(shape: RegExp): RegExpExecArray {
    shape.lastIndex = this.#at;

    const found = shape.exec(this.text);

    if (!found) {
      throw this.wrong(`nothing like ${String(shape)}`);
    }

    this.#at += found[0].length;

    return found;
  }

  private gap(): void {
    while (this.takes(' ')) {
      // Goes on.
    }
  }

  private space(): void {
    while (this.takes(' ') || this.takes('\n')) {
      // Goes on.
    }
  }

  private wrong(what: string): Error {
    return new Error(
      `Terraform does not read this: ${what} at ${JSON.stringify(this.text.slice(this.#at, this.#at + 40))}`,
    );
  }
}

export const blocksIn = (hcl: string): readonly WrittenBlock[] => {
  const { attributes, blocks } = new Reader(hcl).body(false);

  if (attributes.length > 0) {
    throw new Error('Terraform reads no attribute outside a block');
  }

  return blocks;
};

type Settings = Readonly<Record<string, unknown>>;

export interface ReadResource {
  readonly type: string;
  // What its import block adopts.
  readonly adopts: string;
  readonly settings: Settings;
  // The other resources that it refers to, by type and what they adopt.
  readonly refersTo: readonly string[];
}

const plainAt = (block: WrittenBlock, name: string): Written | undefined =>
  block.attributes.find(([each]) => each === name)?.[1];

const entryOf = (from: Written | undefined, key: string): Written | undefined =>
  from?.is === 'object'
    ? from.entries.find(([each]) => each === key)?.[1]
    : undefined;

const once = <T>(all: readonly T[], what: string): T => {
  if (all.length !== 1) {
    throw new Error(
      `Terraform refuses the module: ${all.length} times ${what}`,
    );
  }

  return all[0];
};

/** What each resource of the module is when Terraform applies it, with every reference and file read. */
export const readModule = (
  files: readonly ModuleFile[],
): readonly ReadResource[] => {
  for (const { path } of files) {
    once(
      files.filter((each) => each.path === path),
      `the file ${path}`,
    );

    if (files.some((each) => each.path.startsWith(`${path}/`))) {
      throw new Error(`${path} is a file and a folder`);
    }
  }

  const blocks = files
    .filter(({ path }) => /^[^/]+\.tf$/.test(path))
    .flatMap(({ content }) => blocksIn(content));
  const ofType = (type: string) => blocks.filter((each) => each.type === type);
  const resources = ofType('resource');
  const used: string[] = [];
  const named = (type: string, name: string): WrittenBlock =>
    once(
      resources.filter(
        ({ labels }) => labels[0] === type && labels[1] === name,
      ),
      `the resource ${type}.${name}`,
    );
  const adopted = (type: string, name: string): string => {
    const id = plainAt(
      once(
        ofType('import').filter((each) => {
          const to = plainAt(each, 'to');

          return (
            to?.is === 'reference' && to.to.join('.') === `${type}.${name}`
          );
        }),
        `the import of ${type}.${name}`,
      ),
      'id',
    );

    return id?.is === 'value' ? String(id.value) : 'nothing';
  };

  const resolved = (
    written: Written | undefined,
    refers: Set<string>,
  ): unknown => {
    switch (written?.is) {
      case undefined:
        return undefined;
      case 'value':
        return written.value;
      case 'list':
        return written.items.map((each) => resolved(each, refers));
      case 'object':
        return Object.fromEntries(
          written.entries.map(([key, each]) => [key, resolved(each, refers)]),
        );
      case 'text':
        return written.parts
          .map((each) => String(resolved(each, refers)))
          .join('');
      case 'file': {
        const path = String(resolved(written.path, refers));

        if (!path.startsWith('./')) {
          throw new Error(`${path} is not beside the module`);
        }

        used.push(path.slice(2));

        return once(
          files.filter((each) => `./${each.path}` === path),
          `the file ${path}`,
        ).content;
      }
      case 'reference': {
        const [type, name, attribute, key] = written.to;

        if (type === 'path' && name === 'module') {
          return '.';
        }
        if (type === 'var') {
          const variable = once(
            ofType('variable').filter(({ labels }) => labels[0] === name),
            `the variable ${name}`,
          );

          used.push(`var.${name}`);

          return `${resolved(plainAt(variable, 'sensitive'), refers) === true ? 'asked for in secret' : 'asked for'}${plainAt(variable, 'default') ? ', or none' : ''}`;
        }

        const other = named(type, name);

        refers.add(`${type} ${adopted(type, name)}`);

        if (attribute === 'id') {
          return `${type} ${adopted(type, name)}`;
        }
        const definition = plainAt(other, 'definition');

        if (attribute === 'tools') {
          if (!entryOf(entryOf(definition, 'tools'), key)) {
            throw new Error(`${type}.${name} offers no tool ${key}`);
          }

          return `${String(resolved(entryOf(definition, 'integration'), refers))}.${key}`;
        }
        if (attribute === 'integration') {
          return resolved(entryOf(definition, 'integration'), refers);
        }

        const value = resolved(plainAt(other, attribute), refers);

        if (value === undefined) {
          throw new Error(`${type}.${name} has no ${attribute}`);
        }

        return value;
      }
    }
  };

  const settingsOf = (block: WrittenBlock, refers: Set<string>): Settings => {
    const settings: Record<string, unknown> = Object.fromEntries(
      block.attributes.map(([name, value]) => [name, resolved(value, refers)]),
    );

    for (const type of new Set(block.blocks.map((each) => each.type))) {
      if (type in settings) {
        throw new Error(`${type} is an attribute and a block`);
      }

      settings[type] = block.blocks
        .filter((each) => each.type === type)
        .map((each) => settingsOf(each, refers));
    }

    return settings;
  };

  const read = resources.map((block): ReadResource => {
    const [type, name] = block.labels;
    const refers = new Set<string>();

    named(type, name);

    if (!/^[A-Za-z_][A-Za-z0-9_-]*$/.test(name)) {
      throw new Error(`Terraform takes no resource named ${name}`);
    }

    const settings = settingsOf(block, refers);

    return {
      type,
      adopts: adopted(type, name),
      settings,
      refersTo: [...refers].sort(),
    };
  });

  once(
    [ofType('import').length].filter((each) => each === resources.length),
    'an import for each resource',
  );

  const asked = [
    ...ofType('variable').map(({ labels }) => `var.${labels[0]}`),
    ...files.map(({ path }) => path).filter((path) => path.includes('/')),
  ];

  for (const each of asked) {
    once(
      used.filter((name) => name === each),
      `the use of ${each}`,
    );
  }

  return read;
};

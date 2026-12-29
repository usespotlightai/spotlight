import { posix } from 'node:path';

import {
  attribute,
  type HclAttribute,
  HclExpression,
  HclLines,
  type HclValue,
} from '@platform/hcl/hcl';
import {
  listWithComments,
  type MovedComment,
} from '@platform/hcl/hcl-comments';
import {
  isOverride,
  overriding,
  severalInstances,
  type TerraformSource,
} from '@platform/hcl/hcl-instances';
import {
  hasUnreadTerraform,
  isTerraform,
  mayBeReadElsewhere,
  type RepositoryPath,
} from '@platform/hcl/hcl-readers';
import {
  formatHclAttributes,
  formatHclValue,
  isList,
} from '@platform/hcl/hcl.format';
import {
  type HclLiteral,
  type HclReference,
  type HclSpan,
  HclSyntaxError,
  type ParsedAttribute,
  type ParsedBlock,
  type ParsedBody,
  type ParsedValue,
  parsedHcl,
} from '@platform/hcl/hcl.parse';
import { firstOf, itemAt } from '@shared-kernel/domain/item-at';
import { joinedAccents } from '@shared-kernel/domain/joined-accents';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

interface HclFile {
  readonly path: string;
  readonly content: string;
}

export interface HclReferenceRule {
  readonly type: string;
  readonly attribute: string;
  readonly storedAt: string;
  readonly suffixed: boolean;
}

export interface HclField {
  readonly name: string;
  readonly expected: HclLiteral;
  readonly desired: HclLiteral;
  readonly unset: HclLiteral;
  readonly references?: HclReferenceRule;
  readonly freshFile?: string;
}

export interface HclGuardedBlock {
  readonly type: string;
  readonly expected: Readonly<Record<string, HclLiteral>> | null;
  readonly unset?: Readonly<Record<string, HclLiteral>>;
  readonly desired?: Readonly<Record<string, HclLiteral>>;
}

export interface HclBlockEdit {
  readonly file: HclFile;
  readonly owner: {
    readonly noun: string;
    readonly attribute: string;
    readonly type: string;
    readonly key: string;
    readonly id: string;
  };
  readonly resource: { readonly type: string; readonly key: string };
  // Null edits the resource's own attributes and blocks.
  readonly block: { readonly type: string; readonly key: string } | null;
  readonly fields: readonly HclField[];
  readonly blocks: readonly HclGuardedBlock[];
  readonly module: readonly string[];
  // The files under the folder of the edited one, at any depth.
  readonly files: readonly HclFile[];
  // Every path of the repository, or null when nobody can say.
  readonly repository: readonly RepositoryPath[] | null;
  // The files that earlier edits made for this block.
  readonly made: readonly string[];
  readonly read: (path: string) => Promise<string | null>;
}

export type HclEditErrorCode =
  | 'unparsable'
  | 'block-not-found'
  | 'blocks-ambiguous'
  | 'computed-attribute'
  | 'base-changed'
  | 'file-missing'
  | 'edit-failed';

interface HclEditError {
  readonly code: HclEditErrorCode;
  readonly message: string;
  readonly attribute: string | null;
  readonly expression: string | null;
  readonly wanted: HclLiteral | null;
}

// An attribute the edit leaves alone whose value in the file is not the one the edit starts from. A whole block that is there in only one of them has no values.
interface HclDrift {
  readonly name: string;
  readonly values: {
    readonly expected: HclLiteral;
    readonly found: HclLiteral;
  } | null;
}

/**
 * What Spotlight could not tell from the files: whose the resource is, as Terraform works its owner out, which blocks a
 * dynamic block beside the edited one adds, or whether Terraform outside the folder reads a file that an earlier edit
 * made and this one changes.
 */
type HclCaution = 'owner-unknown' | 'dynamic-blocks' | 'made-file-shared';

// A file an attribute read until now, which the edit left as it is, and the new one it reads instead.
interface HclLeftFile {
  readonly attribute: string;
  readonly path: string;
  // Null when it reads none.
  readonly instead: string | null;
}

// A comment in a list that stood at one item and now stands at another.
interface HclMovedComment extends MovedComment {
  readonly attribute: string;
}

export type HclBlockEdited =
  | {
      readonly ok: true;
      readonly files: readonly HclFile[];
      readonly unchecked: readonly string[];
      readonly drifted: readonly HclDrift[];
      readonly cautions: readonly HclCaution[];
      readonly leftFiles: readonly HclLeftFile[];
      readonly movedComments: readonly HclMovedComment[];
    }
  | { readonly ok: false; readonly error: HclEditError };

interface TextEdit {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

type Resolved =
  | { readonly ok: true; readonly value: HclLiteral; readonly path?: string }
  | { readonly ok: false; readonly why: string };

class HclEditFailure extends Error {
  constructor(readonly error: HclEditError) {
    super(error.message);
  }
}

class OneLineBlock extends Error {}

interface GuardedChange {
  readonly type: string;
  readonly name: string;
  readonly desired: HclLiteral;
  // What it is without the attribute.
  readonly unset?: HclLiteral;
}

const fail = (
  code: HclEditErrorCode,
  message: string,
  more: Partial<Omit<HclEditError, 'code' | 'message'>> = {},
): never => {
  throw new HclEditFailure({
    code,
    message,
    attribute: more.attribute ?? null,
    expression: more.expression ?? null,
    wanted: more.wanted ?? null,
  });
};

const normalised = (value: HclLiteral): HclLiteral =>
  typeof value === 'string'
    ? joinedAccents(value).replace(/\r\n/g, '\n')
    : Array.isArray(value)
      ? value.map(normalised)
      : value;

// Terraform takes both ways to write an accent for the same, so a line that stays keeps the one it has.
const withAccentsOf = (before: string, after: string): string => {
  const lines = new Map(
    before.split('\n').map((each) => [joinedAccents(each), each]),
  );

  return joinedAccents(after)
    .split('\n')
    .map((each) => lines.get(each) ?? each)
    .join('\n');
};

const same = (one: HclLiteral, other: HclLiteral): boolean =>
  JSON.stringify(normalised(one)) === JSON.stringify(normalised(other));

const labelKey = (names: readonly (string | null)[]): string =>
  JSON.stringify(names);

const isLiteralList = (value: HclLiteral): value is readonly HclLiteral[] =>
  Array.isArray(value);

const quotedKey = (key: string): string => JSON.stringify(key);

// The file moved away from the value the edit starts from, for a value the edit changes too: a real conflict.
const baseChanged = (attribute: string): never =>
  fail(
    'base-changed',
    `\`${attribute}\` changed in the repository, and the edit changes it too. The file no longer has the value that the edit starts from.`,
    { attribute },
  );

const changingIn = (guarded: HclGuardedBlock): readonly string[] =>
  Object.entries(guarded.desired ?? {})
    .filter(
      ([name, desired]) =>
        !same(
          guarded.expected?.[name] ?? guarded.unset?.[name] ?? null,
          desired,
        ),
    )
    .map(([name]) => name);

const literalAt = (body: ParsedBody, path: string): string | null => {
  const [name, ...within] = path.split('.');
  const found = body.attributes.find((each) => each.name === name);
  const key = firstOf(within);
  const deeper = within.slice(1);
  const read =
    key === undefined
      ? found?.read
      : deeper.length === 0
        ? found?.entries?.[key]
        : undefined;

  return read?.kind === 'literal' && typeof read.value === 'string'
    ? read.value
    : null;
};

const countOf = (count: number, one: string, many = `${one}s`): string =>
  `${count} ${count === 1 ? one : many}`;

const lineStart = (text: string, at: number): number =>
  text.lastIndexOf('\n', at - 1) + 1;

const indentAt = (text: string, at: number): string => {
  const before = text.slice(lineStart(text, at), at);

  return /^[ \t]*$/.test(before) ? before : '';
};

const levelOf = (indent: string): number =>
  Math.round(indent.replace(/\t/g, '  ').length / 2);

// A list of several texts goes one per line, unless the file kept it on one.
const laidOut = (value: HclLiteral, was: string | null): HclValue =>
  Array.isArray(value) &&
  value.length > 1 &&
  value.every((each) => typeof each === 'string') &&
  (was === null || was.includes('\n'))
    ? HclLines.of(value)
    : value;

const restOfLine = (text: string, at: number): string => {
  const end = text.indexOf('\n', at);

  return text.slice(at, end < 0 ? text.length : end).replace(/\r$/, '');
};

const inRepository = (from: string, path: string): string => {
  const directory = posix.dirname(from);
  const joined = posix.normalize(
    posix.join(directory === '.' ? '' : directory, path),
  );

  return posix.isAbsolute(path) || joined === '..' || joined.startsWith('../')
    ? fail(
        'file-missing',
        `The file ${quotedKey(path)} is outside the repository.`,
      )
    : joined;
};

// Under the block's own name, also with the number that a new file got as the name was taken.
const isOwnFile = (path: string, own: string): boolean =>
  path === own || path.replace(/-\d+(\.[^./]*)?$/, '$1') === own;

const withSuffix = (path: string, suffix: number): string => {
  const dot = path.lastIndexOf('.');

  return dot > path.lastIndexOf('/')
    ? `${path.slice(0, dot)}-${suffix}${path.slice(dot)}`
    : `${path}-${suffix}`;
};

const literally = (text: string): string =>
  text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The names that a new file could get, as far as a text has them, in lower case.
const namesIn = (text: string, fresh: string): readonly string[] => {
  const name = fresh.toLowerCase();
  const dot = name.lastIndexOf('.');
  const at = dot > name.lastIndexOf('/') ? dot : name.length;

  return (
    text
      .toLowerCase()
      .match(
        new RegExp(
          `${literally(name.slice(0, at))}(?:-\\d+)?${literally(name.slice(at))}`,
          'g',
        ),
      ) ?? []
  );
};

// The resource may be in another workspace then.
const hasOwnProvider = (block: ParsedBlock): boolean =>
  block.body.attributes.some(
    (each) => each.name === 'provider' && each.sourceText.includes('.'),
  );

const nameOf = (each: HclField | HclGuardedBlock): string =>
  'name' in each ? each.name : each.type;

class Editing {
  private readonly eol: string;
  private readonly reads = new Map<string, Promise<string | null>>();
  private readonly pendingFiles = new Map<string, string>();
  private readonly movedComments: HclMovedComment[] = [];
  private changesSharedFile = false;
  private readonly sources: readonly TerraformSource[];
  private readonly resources: readonly ParsedBlock[];
  // The first block of each type with each pair of labels.
  private readonly labelled = new Map<string, ParsedBlock>();

  constructor(
    private readonly edit: HclBlockEdit,
    private readonly parsed: ParsedBody,
    private readonly module: readonly TerraformSource[],
    private readonly inside: readonly TerraformSource[],
  ) {
    this.eol = edit.file.content.includes('\r\n') ? '\r\n' : '\n';
    this.sources = [{ path: edit.file.path, body: parsed }, ...module];
    this.resources = this.sources.flatMap(({ body }) => resourcesIn(body));

    for (const block of this.sources.flatMap(({ body }) => body.blocks)) {
      const key = labelKey([block.type, ...block.labels]);

      if (!this.labelled.has(key)) {
        this.labelled.set(key, block);
      }
    }
  }

  private get text(): string {
    return this.edit.file.content;
  }

  private read(path: string): Promise<string | null> {
    const pending = this.pendingFiles.get(path);

    if (pending !== undefined) {
      return Promise.resolve(pending);
    }

    const content = this.reads.get(path) ?? this.edit.read(path);

    this.reads.set(path, content);

    return content;
  }

  // With the edited file as it is now.
  private get files(): readonly HclFile[] {
    const { file, files } = this.edit;

    return [file, ...files.filter((each) => each.path !== file.path)];
  }

  private declared(
    type: 'resource' | 'data',
    kind: string,
    name: string,
  ): ParsedBlock | undefined {
    return this.labelled.get(labelKey([type, kind, name]));
  }

  // Null when only Terraform can tell. The name of a resource says nothing.
  private ownedBy(block: ParsedBlock): boolean | null {
    const { owner } = this.edit;
    const named = block.body.attributes.find(
      (each) => each.name === owner.attribute,
    );

    if (!named || hasOwnProvider(block)) {
      return null;
    }

    const { read, sourceText } = named;

    if (read.kind === 'literal') {
      return read.value === owner.id;
    }

    const data = new RegExp(`^data\\.${owner.type}\\.([\\w-]+)\\.id$`).exec(
      sourceText,
    )?.[1];
    const declared =
      read.kind === 'reference' &&
      read.type === owner.type &&
      read.attribute === 'id' &&
      read.suffix === null
        ? this.declared('resource', owner.type, read.name)
        : nonEmpty(data)
          ? this.declared('data', owner.type, data)
          : undefined;
    const key =
      declared && !hasOwnProvider(declared)
        ? literalAt(declared.body, 'key')
        : null;

    return key === null ? null : key === owner.key;
  }

  private ours(candidates: readonly ParsedBlock[]): {
    readonly found: ParsedBlock | null;
    readonly unknown: number;
  } {
    const mine = candidates.filter((each) => this.ownedBy(each) === true);
    const unknown = candidates.filter((each) => this.ownedBy(each) === null);

    if (mine.length === 1) {
      return { found: mine[0], unknown: unknown.length };
    }
    if (mine.length === 0 && candidates.length === 1 && unknown.length === 1) {
      return { found: unknown[0], unknown: 1 };
    }

    return { found: null, unknown: mine.length > 1 ? 2 : unknown.length };
  }

  private get blockType(): string {
    return this.edit.block?.type ?? this.edit.resource.type;
  }

  // The resource that is edited, or that holds the edited block. Another file of the module may hold it as well.
  private holder(): ParsedBlock {
    const { resource, owner } = this.edit;
    const typed = this.sources
      .filter(({ path }) => path === this.edit.file.path || !isOverride(path))
      .flatMap(({ body }) => resourcesIn(body))
      .filter((each) => each.labels[0] === resource.type);
    const keyed = typed.filter(
      (each) => literalAt(each.body, 'key') === resource.key,
    );
    const { found, unknown } = this.ours(keyed);

    if (found && this.parsed.blocks.includes(found)) {
      return found;
    }

    const place = this.module.length > 0 ? 'folder' : 'file';
    const counted = `${countOf(typed.length, `resource "${resource.type}"`, `resources "${resource.type}"`)} in the ${place}, ${keyed.length} with key ${quotedKey(resource.key)}`;

    return found || keyed.length === 0
      ? fail(
          'block-not-found',
          `The file has no resource "${resource.type}" with key ${quotedKey(resource.key)}. Found: ${counted}`,
        )
      : unknown > 0
        ? fail(
            'blocks-ambiguous',
            `More than one resource "${resource.type}" with key ${quotedKey(resource.key)} can belong to ${owner.noun} ${owner.key}. Found: ${counted}`,
          )
        : fail(
            'block-not-found',
            `The file has no resource "${resource.type}" with key ${quotedKey(resource.key)} for ${owner.noun} ${owner.key}. Found: ${counted}`,
          );
  }

  // An edit has to reach one resource, and that one.
  private reached(holder: ParsedBlock): void {
    const { file, resource, block, owner, fields, blocks } = this.edit;
    const named = `The resource "${resource.type}" with key ${quotedKey(resource.key)}`;
    const several = severalInstances({ path: file.path, block: holder }, [
      ...this.sources,
      ...this.inside,
    ]);

    if (several !== null) {
      fail(
        'blocks-ambiguous',
        `${named} ${several}. One block can then create several of them, and an edit would change them all. Edit it manually in the Terraform source.`,
      );
    }

    const over = overriding(
      holder,
      [
        'key',
        owner.attribute,
        'provider',
        'for_each',
        'count',
        ...(block ? [block.type] : [...fields, ...blocks].map(nameOf)),
      ],
      this.module,
    );

    if (over) {
      fail(
        'edit-failed',
        `${quotedKey(over.path)} overrides \`${over.name}\` of the resource "${resource.type}" with key ${quotedKey(resource.key)}, so an edit of this file may have no effect. Edit it manually in the Terraform source.`,
      );
    }
  }

  private cautions(holder: ParsedBlock): readonly HclCaution[] {
    const { block } = this.edit;

    return [
      ...(this.ownedBy(holder) === null ? (['owner-unknown'] as const) : []),
      ...(block &&
      holder.body.blocks.some(
        (each) => each.type === 'dynamic' && each.labels[0] === block.type,
      )
        ? (['dynamic-blocks'] as const)
        : []),
    ];
  }

  private located(): ParsedBlock {
    const { resource, block } = this.edit;
    const found = this.holder();

    if (block === null) {
      return found;
    }

    const nested = found.body.blocks.filter(
      (each) => each.type === block.type && each.labels.length === 0,
    );
    const matching = nested.filter(
      (each) => literalAt(each.body, 'key') === block.key,
    );
    const dynamic = found.body.blocks.filter(
      (each) => each.type === 'dynamic' && each.labels[0] === block.type,
    ).length;

    if (matching.length === 1) {
      return matching[0];
    }

    const counted = [
      `${countOf(nested.length, `${block.type} block`)} in the resource with key ${quotedKey(resource.key)}`,
      `${matching.length} with key ${quotedKey(block.key)}`,
      ...(dynamic > 0 ? [countOf(dynamic, 'dynamic block')] : []),
    ].join(', ');

    return fail(
      matching.length === 0 ? 'block-not-found' : 'blocks-ambiguous',
      matching.length === 0
        ? `The resource has no ${block.type} block with key ${quotedKey(block.key)}. Found: ${counted}`
        : `The resource has more than one ${block.type} block with key ${quotedKey(block.key)}. Found: ${counted}`,
    );
  }

  private referenced(reference: HclReference): HclLiteral | undefined {
    const target = this.declared('resource', reference.type, reference.name);
    const storedAt =
      this.edit.fields.find(
        (each) =>
          each.references?.type === reference.type &&
          each.references.attribute === reference.attribute,
      )?.references?.storedAt ?? reference.attribute;
    const value = target ? literalAt(target.body, storedAt) : null;

    return value === null ? undefined : `${value}${reference.suffix ?? ''}`;
  }

  private async resolved(
    existing: ParsedAttribute | undefined,
    unset: HclLiteral,
    name: string,
  ): Promise<Resolved> {
    if (!existing) {
      return { ok: true, value: unset };
    }

    const computed = {
      ok: false as const,
      why: `Terraform computes \`${name}\` from \`${existing.sourceText}\`. Edit it manually in the Terraform source.`,
    };
    const literalOf = (read: ParsedValue): HclLiteral | undefined =>
      read.kind === 'literal'
        ? read.value
        : read.kind === 'reference'
          ? this.referenced(read)
          : undefined;
    const { read } = existing;

    switch (read.kind) {
      case 'literal':
        return { ok: true, value: read.value };
      case 'reference': {
        const value = literalOf(read);

        return value === undefined ? computed : { ok: true, value };
      }
      case 'list': {
        const values = read.items.map((each) => literalOf(each.read));

        return values.every((each) => each !== undefined)
          ? { ok: true, value: values }
          : computed;
      }
      case 'file': {
        if (!read.fromModule) {
          return {
            ok: false,
            why: `\`${name}\` reads \`${existing.sourceText}\`. Terraform resolves this path from its working directory. Use file("\${path.module}/${read.path}") or edit the file manually.`,
          };
        }

        const path = inRepository(this.edit.file.path, read.path);
        const content = await this.read(path);

        return content === null
          ? fail('file-missing', this.whyMissing(name, path), {
              attribute: name,
              expression: existing.sourceText,
            })
          : { ok: true, value: content, path };
      }
      case 'computed':
        return computed;
    }
  }

  private whyMissing(name: string, path: string): string {
    const folder = posix.dirname(this.edit.file.path);
    const reads = `\`${name}\` reads ${quotedKey(path)}.`;

    if (folder !== '.' && !path.startsWith(`${folder}/`)) {
      return `${reads} Spotlight reads only the files in ${quotedKey(folder)} and its subfolders. Edit it manually in the Terraform source.`;
    }

    const listed = this.edit.repository?.find((each) => each.path === path);

    return listed
      ? `${reads} Spotlight can't read this file because it's ${listed.isLink ? 'a symbolic link' : 'executable'}. Make it a regular file, or edit it manually in the Terraform source.`
      : `${reads} The repository doesn't have this file.`;
  }

  private referenceFor(
    value: HclLiteral,
    rule: HclReferenceRule,
  ): HclExpression | null {
    if (typeof value !== 'string') {
      return null;
    }

    const dot = value.indexOf('.');
    const key = rule.suffixed ? value.slice(0, Math.max(dot, 0)) : value;

    if (rule.suffixed && dot <= 0) {
      return null;
    }

    const { found } = this.ours(
      this.resources.filter(
        (each) =>
          each.labels[0] === rule.type &&
          literalAt(each.body, rule.storedAt) === key,
      ),
    );

    const name = found?.labels[1];

    if (typeof name !== 'string') {
      return null;
    }

    const traversal = HclExpression.traversal(rule.type, name, rule.attribute);

    return rule.suffixed
      ? HclExpression.template(traversal, value.slice(dot))
      : traversal;
  }

  private valueFor(field: HclField, existing: ParsedAttribute | undefined) {
    const { references: rule } = field;

    if (!rule) {
      return field.desired as HclValue;
    }

    const previous = (existing?.items ?? []).map((each) => ({
      sourceText: each.sourceText,
      value:
        each.read.kind === 'literal'
          ? each.read.value
          : each.read.kind === 'reference'
            ? this.referenced(each.read)
            : undefined,
      used: false,
    }));
    const element = (value: HclLiteral): HclValue => {
      const original = previous.find(
        (each) =>
          !each.used && each.value !== undefined && same(each.value, value),
      );

      if (original) {
        original.used = true;
        return HclExpression.verbatim(original.sourceText);
      }

      return this.referenceFor(value, rule) ?? value;
    };

    return Array.isArray(field.desired)
      ? field.desired.map(element)
      : field.desired === null
        ? null
        : element(field.desired);
  }

  // The value alone where a comment stands around it.
  private placeOf(existing: ParsedAttribute): {
    readonly span: HclSpan;
    readonly comments: readonly HclSpan[];
  } {
    const { core, value, comments } = existing;

    return comments.length === 0
      ? { span: value, comments }
      : {
          span: core,
          comments: comments.filter(
            (each) => each.start >= core.start && each.end <= core.end,
          ),
        };
  }

  // The new value in the place of the old one, with every comment that is there.
  private replacing(
    existing: ParsedAttribute,
    name: string,
    desired: HclLiteral,
    formatted: (isOneLine: boolean) => HclValue,
    level: number,
  ): TextEdit {
    const { span, comments } = this.placeOf(existing);
    const isOneLine = restOfLine(this.text, span.end).trim().length > 0;
    const value = formatted(isOneLine);

    if (comments.length === 0) {
      return {
        ...span,
        text: this.lined(formatHclValue(value, level, !isOneLine)),
      };
    }

    const items = existing.items ?? [];
    const values = isLiteralList(desired) ? desired : null;
    const texts = isList(value)
      ? value.map((each) => formatHclValue(each, level + 1, false))
      : [];
    const used = new Set<number>();
    const kept = texts.map((text, at) => {
      const was = items.findIndex(
        (each, place) =>
          !used.has(place) &&
          (each.sourceText === text ||
            (each.read.kind === 'literal' &&
              same(each.read.value, values?.[at] ?? null))),
      );

      if (was >= 0) {
        used.add(was);
      }

      return was;
    });
    const list =
      values &&
      listWithComments(
        this.text,
        { span, items, comments },
        texts.map((text, at) => {
          const was = kept[at];

          // One item instead of another, at the same place.
          return was >= 0
            ? { text: items[was].sourceText, was }
            : {
                text,
                was: texts.length === items.length && !used.has(at) ? at : null,
              };
        }),
        this.eol,
      );

    if (!list) {
      return this.commentLost(existing, name, desired);
    }

    for (const each of list.moved) {
      this.movedComments.push({ ...each, attribute: name });
    }

    return { ...span, text: list.text };
  }

  private commentLost(
    existing: ParsedAttribute,
    name: string,
    wanted: HclLiteral,
  ): never {
    return fail(
      'edit-failed',
      `\`${name}\` has a comment that this edit would remove. Edit it manually in the Terraform source.`,
      { attribute: name, expression: existing.sourceText, wanted },
    );
  }

  private lined(text: string): string {
    return this.eol === '\n' ? text : text.replace(/\r?\n/g, this.eol);
  }

  // Where the other blocks of the resource have their files, in lower case: the name begins with the key of the block.
  private freshFilesBeside(fresh: string): readonly string[] {
    const { block } = this.edit;
    const name = posix.basename(fresh);

    return block === null || !name.startsWith(block.key)
      ? []
      : this.holder().body.blocks.flatMap((each) => {
          const key =
            each.type === block.type ? literalAt(each.body, 'key') : null;

          return key === null || key === block.key
            ? []
            : [
                `${posix.dirname(fresh)}/${key}${name.slice(block.key.length)}`.toLowerCase(),
              ];
        });
  }

  private withShared(cautions: readonly HclCaution[]): readonly HclCaution[] {
    return this.changesSharedFile
      ? [...cautions, 'made-file-shared']
      : cautions;
  }

  // Null to write into the file it reads now.
  private async freshPath(
    fresh: string,
    current: string,
    attribute: ParsedAttribute,
  ): Promise<string | null> {
    if (
      isOwnFile(current, inRepository(this.edit.file.path, fresh)) &&
      !(await mayBeReadElsewhere({
        target: current,
        isMade: this.edit.made.includes(current),
        own: { path: this.edit.file.path, ...attribute.value },
        files: this.files,
        repository: this.edit.repository,
      }))
    ) {
      this.changesSharedFile ||= hasUnreadTerraform(
        this.edit.repository,
        this.files,
      );

      return null;
    }

    const paths = this.edit.repository;

    if (paths === null) {
      return fail(
        'edit-failed',
        `The new \`${attribute.name}\` needs a new file. The repository has too many files to list, so Spotlight can't tell which file names are free. Edit it manually in the Terraform source.`,
        { attribute: attribute.name, expression: attribute.sourceText },
      );
    }

    // Two names that differ only in capitals are one file on many computers.
    const taken = new Set(
      [
        ...paths.map((each) => each.path),
        ...this.pendingFiles.keys(),
        current,
      ].map((each) => each.toLowerCase()),
    );
    const folder = posix.dirname(inRepository(this.edit.file.path, fresh));
    const link = paths.find(
      (each) =>
        each.isLink &&
        (folder === each.path || folder.startsWith(`${each.path}/`)),
    );

    if (link) {
      return fail(
        'edit-failed',
        `The new \`${attribute.name}\` needs a new file in ${quotedKey(folder)}, but ${quotedKey(link.path)} is a symbolic link. Edit it manually in the Terraform source.`,
        { attribute: attribute.name, expression: attribute.sourceText },
      );
    }

    // Something may read it already, though it is not there, or another block may have its own file there.
    const named = new Set([
      ...this.files.flatMap((each) => namesIn(each.content, fresh)),
      ...this.freshFilesBeside(fresh),
    ]);

    for (let suffix = 1; ; suffix += 1) {
      const chosen = suffix === 1 ? fresh : withSuffix(fresh, suffix);
      const path = inRepository(this.edit.file.path, chosen);

      if (
        !taken.has(path.toLowerCase()) &&
        !named.has(chosen.toLowerCase()) &&
        (await this.edit.read(path)) === null
      ) {
        return chosen;
      }
    }
  }

  // The attributes that stand as an edit adds them: behind all others and a blank line, without a comment.
  private addedIn(body: ParsedBody): {
    readonly behind: ParsedAttribute;
    readonly added: readonly ParsedAttribute[];
  } | null {
    const added: ParsedAttribute[] = [];

    for (const each of [...body.attributes].reverse()) {
      const next = itemAt(added, 0);
      const between = this.text.slice(
        each.span.end,
        next?.span.start ?? body.closesAt,
      );

      if (next && /^[^\n]*\n[ \t]*\r?\n[ \t]*$/.test(between)) {
        return { behind: each, added };
      }
      if (
        each.comments.length > 0 ||
        !(next ? /^[ \t]*\r?\n[ \t]*$/ : /^[ \t]*\r?\n/).test(between)
      ) {
        return null;
      }
      added.unshift(each);
    }

    return null;
  }

  private addedNames(body: ParsedBody): ReadonlySet<string> {
    return new Set(this.addedIn(body)?.added.map((each) => each.name));
  }

  // Undone, what an edit added is gone. Anything else that is unset stays where it is, as null.
  private removals(
    body: ParsedBody,
    gone: ReadonlySet<string>,
  ): readonly TextEdit[] {
    const group = this.addedIn(body);

    if (!group || gone.size === 0) {
      return [];
    }

    const { behind, added } = group;
    const lineEnd = ({ span }: ParsedAttribute): number => {
      const newline = this.text.indexOf('\n', span.end);

      return this.text[newline - 1] === '\r' ? newline - 1 : newline;
    };

    return added.every((each) => gone.has(each.name))
      ? [
          {
            start: lineEnd(behind),
            end: lineEnd(added[added.length - 1]),
            text: '',
          },
        ]
      : added
          .filter((each) => gone.has(each.name))
          .map((each) => ({
            start: lineStart(this.text, each.span.start),
            end: this.text.indexOf('\n', each.span.end) + 1,
            text: '',
          }));
  }

  private insertion(
    body: ParsedBody,
    indent: string,
    lines: readonly string[],
  ) {
    const last = body.attributes.reduce<ParsedAttribute | null>(
      (latest, each) =>
        latest === null || each.span.end > latest.span.end ? each : latest,
      null,
    );
    const newline = last ? this.text.indexOf('\n', last.span.end) : -1;

    if (newline < 0 || newline > body.closesAt) {
      throw new OneLineBlock();
    }

    const at = this.text[newline - 1] === '\r' ? newline - 1 : newline;

    return {
      start: at,
      end: at,
      text: this.lined(
        `\n\n${lines.map((each) => `${indent}${each}`).join('\n')}`,
      ),
    };
  }

  async edited(): Promise<{
    readonly files: readonly HclFile[];
    readonly unchecked: readonly string[];
    readonly drifted: readonly HclDrift[];
    readonly cautions: readonly HclCaution[];
    readonly leftFiles: readonly HclLeftFile[];
    readonly movedComments: readonly HclMovedComment[];
  }> {
    const holder = this.holder();

    this.reached(holder);

    const cautions = this.cautions(holder);
    const block = this.located();
    const keyLine = block.body.attributes.find((each) => each.name === 'key');
    const indent = keyLine ? indentAt(this.text, keyLine.span.start) : '';
    const edits: TextEdit[] = [];
    const inserted: HclAttribute[] = [];
    const unchecked: string[] = [];
    const drifted: HclDrift[] = [];
    const leftFiles: HclLeftFile[] = [];
    const changed: HclField[] = [];
    const gone = new Set<string>();
    const added = this.addedNames(block.body);
    const writes: (() => Promise<void>)[] = [];

    for (const field of this.edit.fields) {
      const existing = block.body.attributes.find(
        (each) => each.name === field.name,
      );
      const current = await this.resolved(existing, field.unset, field.name);
      const changes = !same(field.expected, field.desired);

      if (!current.ok) {
        if (changes) {
          fail('computed-attribute', current.why, {
            attribute: field.name,
            expression: existing?.sourceText ?? null,
            wanted: field.desired,
          });
        }
        unchecked.push(field.name);
        continue;
      }
      if (!same(current.value, field.expected)) {
        if (changes) {
          baseChanged(field.name);
        }
        drifted.push({
          name: field.name,
          values: { expected: field.expected, found: current.value },
        });
        continue;
      }
      if (!changes) {
        continue;
      }

      changed.push(field);

      if (nonEmpty(current.path) && field.desired === null) {
        leftFiles.push({
          attribute: field.name,
          path: current.path,
          instead: null,
        });
      }

      if (added.has(field.name) && same(field.desired, field.unset)) {
        gone.add(field.name);
        continue;
      }
      if (!existing) {
        inserted.push(attribute(field.name, this.valueFor(field, existing)));
        continue;
      }

      if (
        existing.read.kind === 'file' &&
        typeof field.desired === 'string' &&
        nonEmpty(field.freshFile) &&
        nonEmpty(current.path) &&
        typeof current.value === 'string'
      ) {
        const expected = current.value;
        const fresh = field.freshFile;
        const path = current.path;
        const desired = field.desired;
        const place = this.placeOf(existing);

        writes.push(async () => {
          const chosen = await this.freshPath(fresh, path, existing);
          const target =
            chosen === null ? path : inRepository(this.edit.file.path, chosen);

          this.pendingFiles.set(
            target,
            withAccentsOf(
              expected,
              expected.includes('\r\n')
                ? desired.replace(/\r?\n/g, '\r\n')
                : desired,
            ),
          );

          if (chosen !== null) {
            leftFiles.push({ attribute: field.name, path, instead: target });
            if (place.comments.length > 0) {
              this.commentLost(existing, field.name, desired);
            }

            edits.push({
              ...place.span,
              text: HclExpression.moduleFile(chosen).sourceText,
            });
          }
        });
        continue;
      }

      if (existing.read.kind === 'file' && typeof field.desired === 'string') {
        fail(
          'edit-failed',
          `\`${field.name}\` reads \`${existing.sourceText}\`. Spotlight writes only the ${this.blockType} block's own files. Edit it manually in the Terraform source.`,
          {
            attribute: field.name,
            expression: existing.sourceText,
            wanted: field.desired,
          },
        );
      }

      edits.push(
        this.replacing(
          existing,
          field.name,
          field.desired,
          () => this.valueFor(field, existing),
          levelOf(indent),
        ),
      );
    }

    for (const each of this.removals(block.body, gone)) {
      edits.push(each);
    }

    const rewritten: GuardedChange[] = [];

    for (const guarded of this.edit.blocks) {
      rewritten.push(
        ...(await this.guard(block, guarded, { unchecked, drifted }, edits)),
      );
    }

    for (const write of writes) {
      await write();
    }

    if (inserted.length > 0) {
      edits.push(
        this.insertion(block.body, indent, formatHclAttributes(inserted)),
      );
    }

    const files = [...this.pendingFiles].map(([path, content]) => ({
      path,
      content,
    }));

    if (edits.length === 0) {
      return {
        files,
        unchecked,
        drifted,
        cautions: this.withShared(cautions),
        leftFiles,
        movedComments: [],
      };
    }

    const content = [...edits]
      .sort((one, other) => other.start - one.start)
      .reduce(
        (text, each) =>
          `${text.slice(0, each.start)}${each.text}${text.slice(each.end)}`,
        this.text,
      );

    await this.readBack(content, changed, rewritten);

    return {
      files: [{ path: this.edit.file.path, content }, ...files],
      unchecked,
      drifted,
      cautions: this.withShared(cautions),
      leftFiles,
      movedComments: this.movedComments,
    };
  }

  private async guard(
    block: ParsedBlock,
    guarded: HclGuardedBlock,
    noted: { readonly unchecked: string[]; readonly drifted: HclDrift[] },
    edits: TextEdit[],
  ): Promise<readonly GuardedChange[]> {
    const found = block.body.blocks.filter(
      (each) => each.type === guarded.type && each.labels.length === 0,
    );
    const changing = changingIn(guarded);
    const wholeBlockDrifted = (): readonly GuardedChange[] => {
      if (changing.length > 0) {
        baseChanged(guarded.type);
      }
      noted.drifted.push({ name: guarded.type, values: null });
      return [];
    };

    if (!guarded.expected) {
      return found.length > 0 ? wholeBlockDrifted() : [];
    }

    const nested = firstOf(found);

    if (!nested || found.length > 1) {
      return wholeBlockDrifted();
    }

    for (const [name, expected] of Object.entries(guarded.expected)) {
      const attribute = `${guarded.type}.${name}`;
      const current = await this.resolved(
        nested.body.attributes.find((each) => each.name === name),
        guarded.unset?.[name] ?? null,
        attribute,
      );

      if (!current.ok) {
        noted.unchecked.push(attribute);
      } else if (!same(current.value, expected)) {
        if (changing.includes(name)) {
          baseChanged(attribute);
        }
        noted.drifted.push({
          name: attribute,
          values: { expected, found: current.value },
        });
      }
    }

    return this.rewritten(nested, guarded, edits);
  }

  private rewritten(
    nested: ParsedBlock,
    guarded: HclGuardedBlock,
    edits: TextEdit[],
  ): readonly GuardedChange[] {
    const changes: GuardedChange[] = [];
    const inserted: HclAttribute[] = [];
    const gone = new Set<string>();
    const added = this.addedNames(nested.body);

    for (const name of changingIn(guarded)) {
      const desired = guarded.desired?.[name] ?? null;
      const path = `${guarded.type}.${name}`;
      const existing = nested.body.attributes.find(
        (each) => each.name === name,
      );

      // Left out, it reads as unset: write it in.
      if (!existing && guarded.unset && name in guarded.unset) {
        inserted.push(attribute(name, laidOut(desired, null)));
        changes.push({ type: guarded.type, name, desired });
        continue;
      }

      if (
        added.has(name) &&
        guarded.unset &&
        name in guarded.unset &&
        same(desired, guarded.unset[name])
      ) {
        gone.add(name);
        changes.push({
          type: guarded.type,
          name,
          desired,
          unset: guarded.unset[name],
        });
        continue;
      }

      if (!existing || existing.read.kind !== 'literal') {
        return fail(
          'edit-failed',
          `\`${path}\` is an expression. Spotlight can only update literal values. Edit it manually in the Terraform source.`,
          {
            attribute: path,
            expression: existing?.sourceText ?? null,
            wanted: desired,
          },
        );
      }

      const hasComments = this.placeOf(existing).comments.length > 0;

      edits.push(
        this.replacing(
          existing,
          path,
          desired,
          (isOneLine) =>
            isOneLine || hasComments
              ? desired
              : laidOut(desired, existing.sourceText),
          levelOf(indentAt(this.text, existing.span.start)),
        ),
      );
      changes.push({ type: guarded.type, name, desired });
    }

    for (const each of this.removals(nested.body, gone)) {
      edits.push(each);
    }

    const { attributes } = nested.body;
    const last = itemAt(attributes, attributes.length - 1);

    if (inserted.length === 0) {
      return changes;
    }

    try {
      if (!last) {
        throw new OneLineBlock();
      }

      edits.push(
        this.insertion(
          nested.body,
          indentAt(this.text, last.span.start),
          formatHclAttributes(inserted),
        ),
      );
    } catch (error) {
      if (!(error instanceof OneLineBlock)) {
        throw error;
      }

      return fail(
        'edit-failed',
        `The \`${guarded.type}\` block is written on one line, so Spotlight cannot add \`${inserted.map((each) => each.name).join('`, `')}\` to it. Edit it manually in the Terraform source.`,
        { attribute: `${guarded.type}.${firstOf(inserted)?.name ?? ''}` },
      );
    }

    return changes;
  }

  private async readBack(
    content: string,
    changed: readonly HclField[],
    rewritten: readonly GuardedChange[],
  ): Promise<void> {
    let parsed: ParsedBody;

    try {
      parsed = await parsedHcl(content);
    } catch (error) {
      if (error instanceof HclSyntaxError) {
        fail(
          'edit-failed',
          `Spotlight's edit of the file ${error.message}. Edit the Terraform file manually.`,
        );
      }
      throw error;
    }

    const again = new Editing(
      { ...this.edit, file: { ...this.edit.file, content } },
      parsed,
      this.module,
      this.inside,
    );

    for (const [path, text] of this.pendingFiles) {
      again.pendingFiles.set(path, text);
    }

    const block = again.located();

    for (const field of changed) {
      const read = await again.resolved(
        block.body.attributes.find((each) => each.name === field.name),
        field.unset,
        field.name,
      );

      if (!read.ok || !same(read.value, field.desired)) {
        fail(
          'edit-failed',
          `Spotlight's edit of \`${field.name}\` reads back with a different value. Edit it manually in the Terraform source.`,
          { attribute: field.name, wanted: field.desired },
        );
      }
    }

    for (const change of rewritten) {
      const attribute = `${change.type}.${change.name}`;
      const nested = block.body.blocks.find(
        (each) => each.type === change.type && each.labels.length === 0,
      );
      const read = nested
        ? await again.resolved(
            nested.body.attributes.find((each) => each.name === change.name),
            change.unset ?? null,
            attribute,
          )
        : null;

      if (!read?.ok || !same(read.value, change.desired)) {
        fail(
          'edit-failed',
          `Spotlight's edit of \`${attribute}\` reads back with a different value. Edit it manually in the Terraform source.`,
          { attribute, wanted: change.desired },
        );
      }
    }
  }

  expanded(): string {
    const block = this.located();
    const { body } = block;

    if (body.commented || body.blocks.length > 0) {
      return fail(
        'edit-failed',
        `The ${this.blockType} block is written on one line${body.commented ? ' with a comment' : ''}, so Spotlight can't add to it. Edit it manually in the Terraform source.`,
      );
    }

    const indent = indentAt(this.text, block.span.start);
    const header = this.text.slice(block.span.start, body.opensAt).trimEnd();
    const lines = formatHclAttributes(
      body.attributes.map((each) =>
        attribute(each.name, HclExpression.verbatim(each.sourceText)),
      ),
    ).map((each) => `${indent}  ${each}`);

    return `${this.text.slice(0, block.span.start)}${[header, ...lines, `${indent}}`].join(this.eol)}${this.text.slice(block.span.end)}`;
  }
}

const parsedOrFailed = async (
  text: string,
  path?: string,
): Promise<ParsedBody> => {
  try {
    return await parsedHcl(text);
  } catch (error) {
    if (error instanceof HclSyntaxError) {
      return fail(
        'unparsable',
        `The file${nonEmpty(path) ? ` ${quotedKey(path)}` : ''} ${error.message}.`,
      );
    }
    throw error;
  }
};

const resourcesIn = (parsed: ParsedBody): readonly ParsedBlock[] =>
  parsed.blocks.filter(
    (each) =>
      each.type === 'resource' &&
      each.labels.length === 2 &&
      each.labels.every((label) => label !== null),
  );

// The time to read a file grows with its size, and files that people write have a few kilobytes.
const LARGEST_FILE_BYTES = 1_000_000;

const checkSize = ({ path, content }: HclFile): void => {
  if (Buffer.byteLength(content) > LARGEST_FILE_BYTES) {
    fail(
      'unparsable',
      `The file ${quotedKey(path)} is larger than 1 MB, and Spotlight doesn't read Terraform files above that size. Split it into smaller files, or make the change manually in the Terraform source.`,
    );
  }
};

const moduleOf = async (edit: HclBlockEdit): Promise<TerraformSource[]> => {
  const sources: TerraformSource[] = [];

  for (const path of edit.module) {
    const content = path === edit.file.path ? null : await edit.read(path);

    if (content !== null) {
      checkSize({ path, content });
      sources.push({ path, body: await parsedOrFailed(content, path) });
    }
  }

  return sources;
};

// The files of the folders in the module, except those that Terraform could not read either.
const insideOf = async (edit: HclBlockEdit): Promise<TerraformSource[]> => {
  const sources: TerraformSource[] = [];

  for (const { path, content } of edit.files) {
    if (
      path !== edit.file.path &&
      !edit.module.includes(path) &&
      isTerraform(path) &&
      !path.endsWith('.json')
    ) {
      checkSize({ path, content });

      try {
        sources.push({ path, body: await parsedHcl(content) });
      } catch (error) {
        if (!(error instanceof HclSyntaxError)) {
          throw error;
        }
      }
    }
  }

  return sources;
};

const edited = async (edit: HclBlockEdit) => {
  checkSize(edit.file);

  const module = await moduleOf(edit);
  const inside = await insideOf(edit);
  const editing = new Editing(
    edit,
    await parsedOrFailed(edit.file.content),
    module,
    inside,
  );

  try {
    return await editing.edited();
  } catch (error) {
    if (!(error instanceof OneLineBlock)) {
      throw error;
    }

    const content = editing.expanded();

    return new Editing(
      { ...edit, file: { ...edit.file, content } },
      await parsedOrFailed(content),
      module,
      inside,
    ).edited();
  }
};

export const editedHclBlock = async (
  edit: HclBlockEdit,
): Promise<HclBlockEdited> => {
  try {
    return { ok: true, ...(await edited(edit)) };
  } catch (error) {
    if (error instanceof HclEditFailure) {
      return { ok: false, error: error.error };
    }
    throw error;
  }
};

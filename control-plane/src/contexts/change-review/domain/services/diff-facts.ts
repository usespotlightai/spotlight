import { soleHolderIn } from '@change-review/domain/services/block-search';
import type { CodeReading } from '@change-review/domain/services/code-reading';
import { groupedBy } from '@change-review/domain/services/grouped-by';
import { indexedFacts } from '@change-review/domain/services/symbol-links';
import type {
  Diff,
  DiffFile,
  DiffHunk,
} from '@change-review/domain/value-objects/diff.vo';
import type { HunkId } from '@change-review/domain/value-objects/stack-ids';
import {
  NO_INDEX,
  type SymbolIndex,
} from '@change-review/domain/value-objects/symbol-index.vo';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

const FILE_CLASSES = [
  'lockfile',
  'generated',
  'snapshot',
  'migration',
  'config',
  'test',
  'docs',
  'source',
] as const;

export type FileClass = (typeof FILE_CLASSES)[number];

const LINK_KINDS = ['uses', 'removes', 'tests', 'moves', 'replaces'] as const;

export type LinkKind = (typeof LINK_KINDS)[number];

export interface HunkFacts {
  readonly hunk: HunkId;
  readonly path: string;
  readonly fileClass: FileClass;
  readonly incidental: boolean;
  readonly renamed: boolean;
  readonly moved: boolean;
  readonly linkable: boolean;
  readonly defines: readonly string[];
  readonly outside: readonly string[];
}

export interface HunkLink {
  readonly kind: LinkKind;
  readonly from: HunkId;
  readonly to: HunkId;
  readonly because: readonly string[];
}

export interface FileImport {
  readonly from: string;
  readonly to: string;
}

export interface DiffFacts {
  readonly hunks: readonly HunkFacts[];
  readonly links: readonly HunkLink[];
  readonly imports: readonly FileImport[];
}

export const linkFact = ({ kind, to, because }: HunkLink): string => {
  const symbols = because.join(', ');

  switch (kind) {
    case 'uses':
      return `uses ${symbols} from ${to}`;
    case 'removes':
      return `removes ${symbols}, which ${to} stops using`;
    case 'tests':
      return `tests ${symbols} in ${to}`;
    case 'moves':
      return `moves code from ${to}`;
    case 'replaces':
      return `replaces ${symbols}, which ${to} removes`;
  }
};

/** Whether both hunks of a link belong in one layer. */
export const bindsTogether = ({ kind }: Pick<HunkLink, 'kind'>): boolean =>
  kind === 'moves' || kind === 'replaces';

export const connectedGroups = (
  hunks: readonly HunkId[],
  links: readonly HunkLink[],
): HunkId[][] => {
  const parent = new Map<HunkId, HunkId>(hunks.map((hunk) => [hunk, hunk]));
  const size = new Map<HunkId, number>(hunks.map((hunk) => [hunk, 1]));
  const root = (hunk: HunkId): HunkId => {
    let top = hunk;

    while (parent.get(top) !== top) {
      top = parent.get(top) ?? top;
    }
    for (let at = hunk; at !== top;) {
      const next = parent.get(at) ?? top;
      parent.set(at, top);
      at = next;
    }
    return top;
  };

  for (const { from, to } of links) {
    if (parent.has(from) && parent.has(to)) {
      const [a, b] = [root(from), root(to)];

      if (a !== b) {
        const [small, large] =
          (size.get(a) ?? 1) < (size.get(b) ?? 1) ? [a, b] : [b, a];
        parent.set(small, large);
        size.set(large, (size.get(large) ?? 1) + (size.get(small) ?? 1));
      }
    }
  }

  const groups = new Map<HunkId, HunkId[]>();

  for (const hunk of hunks) {
    const top = root(hunk);
    const group = groups.get(top);

    if (group) {
      group.push(hunk);
    } else {
      groups.set(top, [hunk]);
    }
  }

  return [...groups.values()];
};

export const placedHunks = (facts: DiffFacts): HunkId[] =>
  facts.hunks.filter((each) => !each.incidental).map((each) => each.hunk);

export const definitionsOf = (
  facts: DiffFacts,
): ((hunk: HunkId) => readonly string[]) => {
  const defined = new Map<string, readonly string[]>(
    facts.hunks.map((each) => [each.hunk, each.defines]),
  );

  return (hunk) => defined.get(hunk) ?? [];
};

const MAX_DEFINERS = 3;

const MIN_MOVED_LINES = 3;

const IDENTIFIER = /[A-Za-z_$][\w$]*/g;

const squeezed = (lines: readonly string[]): string =>
  lines.join('').replace(/\s+/g, '');

interface ChangedText {
  readonly added: readonly string[];
  readonly removed: readonly string[];
  readonly addedText: string;
  readonly removedText: string;
}

const changedTextOf = ({ patch }: DiffHunk): ChangedText => {
  const lines = patch.split('\n').slice(1);
  const after = (sign: '+' | '-') =>
    lines.filter((line) => line.startsWith(sign)).map((line) => line.slice(1));
  const [added, removed] = [after('+'), after('-')];

  return {
    added,
    removed,
    addedText: squeezed(added),
    removedText: squeezed(removed),
  };
};

const formattingOnly = (changed: ChangedText): boolean =>
  changed.added.length + changed.removed.length > 0 &&
  changed.addedText === changed.removedText;

const stemOf = (path: string): string =>
  (path.split('/').pop() ?? path)
    .replace(/^test_/, '')
    .replace(/(_test|\.test|\.spec)?\.[^.]+$/, '');

const importedStems = (
  reading: CodeReading,
  file: DiffFile,
  added: readonly string[],
): string[] =>
  reading
    .importsIn(file.path, added)
    .map(
      (specifier) => specifier.split(/[/.]/).filter(Boolean).pop() ?? specifier,
    );

const movedBlockOf = ({ removed, removedText }: ChangedText): string | null =>
  removedText.length > 0 &&
  removed.filter((line) => line.trim()).length >= MIN_MOVED_LINES
    ? removedText
    : null;

const classesOf = (reading: CodeReading): ((path: string) => FileClass) => {
  const known = new Map<string, FileClass>();

  return (path) => {
    const fileClass = known.get(path) ?? reading.classOf(path);
    known.set(path, fileClass);
    return fileClass;
  };
};

const foldersOf = (path: string): string[] =>
  path
    .split('/')
    .slice(0, -1)
    .map((_, at, names) => names.slice(0, at + 1).join('/'));

// Git refuses to create a file while one at the same path, or a folder or file in its way, is still there.
const replacementsIn = (diff: Diff): HunkLink[] => {
  const removed = diff.files.flatMap((file) => {
    const path = file.status === 'deleted' ? file.path : file.previousPath;

    return nonEmpty(path)
      ? file.hunks.map((hunk) => ({ file, path, hunk: hunk.id }))
      : [];
  });
  const at = groupedBy(removed, ({ path }) => path);
  const inside = groupedBy(
    removed.flatMap((gone) =>
      foldersOf(gone.path).map((folder) => ({ folder, gone })),
    ),
    ({ folder }) => folder,
  );

  return diff.files
    .filter(({ status }) => status === 'added' || status === 'renamed')
    .flatMap((file) =>
      [
        ...[file.path, ...foldersOf(file.path)].flatMap(
          (path) => at.get(path) ?? [],
        ),
        ...(inside.get(file.path) ?? []).map(({ gone }) => gone),
      ]
        .filter((gone) => gone.file !== file)
        .flatMap((gone) =>
          file.hunks.map((hunk) => ({
            kind: 'replaces' as const,
            from: hunk.id,
            to: gone.hunk,
            because: [gone.path],
          })),
        ),
    );
};

export const factsOf = (
  diff: Diff,
  reading: CodeReading,
  index: SymbolIndex = NO_INDEX,
): DiffFacts => {
  const classOf = classesOf(reading);
  const indexed = indexedFacts(diff, index, (path) => classOf(path) === 'test');
  const entries = diff.files.flatMap((file) =>
    file.hunks.map((hunk) => ({
      file,
      hunk,
      fileClass: classOf(file.path),
      changed: changedTextOf(hunk),
    })),
  );

  const replacements = replacementsIn(diff);
  const replacing = new Set(replacements.flatMap(({ from, to }) => [from, to]));

  const incidentalHunks = new Set(
    entries
      .filter(
        ({ file, hunk, fileClass, changed }) =>
          fileClass === 'lockfile' ||
          fileClass === 'generated' ||
          fileClass === 'snapshot' ||
          (!replacing.has(hunk.id) &&
            ((file.status === 'renamed' && hunk.patch === '') ||
              (hunk.patch !== '' && formattingOnly(changed)))),
      )
      .map(({ hunk }) => hunk.id),
  );
  const substantive = entries.filter(
    ({ hunk }) => !incidentalHunks.has(hunk.id),
  );

  const additions = substantive.map((each) => ({
    ...each,
    text: each.changed.addedText,
  }));
  const holderOf = soleHolderIn(additions);
  const moves: HunkLink[] = additions.flatMap((source) => {
    const block = movedBlockOf(source.changed);
    const target = block === null ? null : holderOf(block, source);

    return target
      ? [
          {
            kind: 'moves' as const,
            from: target.hunk.id,
            to: source.hunk.id,
            because: [`${source.file.path} → ${target.file.path}`],
          },
        ]
      : [];
  });

  const movedHunks = new Set(moves.flatMap(({ from, to }) => [from, to]));

  const hunks: HunkFacts[] = entries.map(
    ({ file, hunk, fileClass, changed }) => {
      const renamed = file.status === 'renamed' && hunk.patch === '';
      const incidental = incidentalHunks.has(hunk.id);

      return {
        hunk: hunk.id,
        path: file.path,
        fileClass,
        incidental,
        renamed,
        moved: movedHunks.has(hunk.id),
        linkable:
          !incidental &&
          (indexed.covered.has(hunk.id) || reading.reads(file.path)),
        defines: incidental
          ? []
          : indexed.covered.has(hunk.id)
            ? (indexed.defines.get(hunk.id) ?? [])
            : [...reading.definitionsIn(file.path, changed.added)],
        outside: incidental ? [] : (indexed.outside.get(hunk.id) ?? []),
      };
    },
  );

  const known = new Map(hunks.map((each) => [each.hunk, each]));
  const definers = groupedBy(
    hunks.flatMap(({ hunk, defines }) =>
      defines
        .filter((name) => !/\s/.test(name))
        .map((symbol) => ({ symbol, hunk })),
    ),
    ({ symbol }) => symbol,
  );
  const sources = hunks
    .filter((each) => each.fileClass === 'source' && !each.incidental)
    .map(({ hunk, path }) => ({
      hunk,
      name: path.split('/').pop() ?? path,
      stem: stemOf(path),
    }));

  const linked = new Map<
    string,
    { kind: LinkKind; from: HunkId; to: HunkId; because: Set<string> }
  >();

  const link = (kind: LinkKind, from: HunkId, to: HunkId, because: string) => {
    const key = `${kind}:${from}>${to}`;
    const entry = linked.get(key) ?? {
      kind,
      from,
      to,
      because: new Set<string>(),
    };

    entry.because.add(because);
    linked.set(key, entry);
  };

  for (const { file, hunk, changed } of entries) {
    const facts = known.get(hunk.id);

    if (!facts || facts.incidental) {
      continue;
    }

    const used = new Set(
      indexed.covered.has(hunk.id)
        ? []
        : changed.added.flatMap((line) => line.match(IDENTIFIER) ?? []),
    );

    for (const symbol of used) {
      const where = definers.get(symbol) ?? [];

      if (where.length > MAX_DEFINERS) {
        continue;
      }

      for (const definer of where) {
        if (definer.hunk !== hunk.id) {
          link('uses', hunk.id, definer.hunk, symbol);
        }
      }
    }

    if (facts.fileClass !== 'test') {
      continue;
    }

    const stems = new Set([
      stemOf(file.path),
      ...(indexed.covered.has(hunk.id)
        ? []
        : importedStems(reading, file, changed.added)),
    ]);

    for (const source of sources) {
      if (stems.has(source.stem)) {
        link('tests', hunk.id, source.hunk, source.name);
      }
    }
  }

  for (const { from, to, because } of indexed.tests) {
    const source = known.get(to);

    if (
      !known.get(from)?.incidental &&
      source?.fileClass === 'source' &&
      !source.incidental
    ) {
      link('tests', from, to, because);
    }
  }

  for (const { kind, from, to, because } of indexed.links) {
    if (!known.get(from)?.incidental && !known.get(to)?.incidental) {
      link(kind, from, to, because);
    }
  }

  return {
    hunks,
    imports: index.files
      .filter((file) => file.side === 'after')
      .flatMap((file) =>
        file.imports.flatMap((each) =>
          each.resolved.map((to) => ({ from: file.path, to })),
        ),
      ),
    links: [
      ...[...linked.values()].map(({ kind, from, to, because }) => ({
        kind,
        from,
        to,
        because: [...because].sort(),
      })),
      ...moves,
      ...replacements.filter(
        ({ from, to }) =>
          !incidentalHunks.has(from) && !incidentalHunks.has(to),
      ),
    ],
  };
};

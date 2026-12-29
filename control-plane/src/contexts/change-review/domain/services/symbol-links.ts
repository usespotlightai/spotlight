import { groupedBy } from '@change-review/domain/services/grouped-by';
import {
  changedLinesOf,
  type Diff,
} from '@change-review/domain/value-objects/diff.vo';
import type { HunkId } from '@change-review/domain/value-objects/stack-ids';
import type {
  IndexedFile,
  IndexedImport,
  IndexedSymbol,
  SourceSide,
  SymbolIndex,
  SymbolKind,
} from '@change-review/domain/value-objects/symbol-index.vo';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

interface SymbolLink {
  readonly from: HunkId;
  readonly to: HunkId;
  readonly because: string;
}

interface UsageLink extends SymbolLink {
  readonly kind: 'uses' | 'removes';
}

export interface IndexedFacts {
  readonly covered: ReadonlySet<HunkId>;
  readonly defines: ReadonlyMap<HunkId, readonly string[]>;
  readonly outside: ReadonlyMap<HunkId, readonly string[]>;
  readonly links: readonly UsageLink[];
  readonly tests: readonly SymbolLink[];
}

const MAX_MEMBER_DEFINERS = 3;

const MIN_MEMBER_NAME = 4;

const MAX_OUTSIDE = 6;

const WILDCARD = /^(:\w+|\{[^}]*\}|<[^>]*>|\*)$/;

const segmentsOf = (path: string): string[] =>
  path
    .replace(/^\w+:\/\/[^/]+/, '')
    .split(/[?#]/)[0]
    ?.split('/')
    .filter(Boolean) ?? [];

const routePathOf = (route: string): string => route.replace(/^\S+\s+/, '');

const routeMatches = (route: string, used: string): boolean => {
  const wanted = segmentsOf(routePathOf(route));
  const actual = segmentsOf(used);
  const offset = actual.length - wanted.length;

  return (
    wanted.filter((segment) => !WILDCARD.test(segment)).length >= 2 &&
    offset >= 0 &&
    wanted.every((segment, at) => {
      const other = actual[offset + at] ?? '';
      return (
        WILDCARD.test(segment) || WILDCARD.test(other) || segment === other
      );
    })
  );
};

const exposes = (symbol: IndexedSymbol, name: string): boolean =>
  name === 'default'
    ? symbol.exportedAs.includes('default')
    : symbol.exportedAs.includes(name) ||
      (symbol.exportedAs.length === 0 && symbol.name === name);

const VALUE_KINDS: ReadonlySet<SymbolKind> = new Set([
  'function',
  'class',
  'constant',
  'component',
]);

const kindGroupOf = (kind: SymbolKind): string =>
  VALUE_KINDS.has(kind) ? 'value' : kind;

const containerOf = (file: IndexedFile, symbol: IndexedSymbol): string | null =>
  file.symbols
    .filter(
      (each) =>
        each.kind === 'class' &&
        each !== symbol &&
        each.line <= symbol.line &&
        each.endLine >= symbol.endLine,
    )
    .sort((a, b) => b.line - a.line)[0]?.name ?? null;

const bySide = (
  files: readonly IndexedFile[],
): Record<SourceSide, ReadonlyMap<string, IndexedFile>> => {
  const on = (side: SourceSide) =>
    new Map(
      files
        .filter((file) => file.side === side)
        .map((file) => [file.path, file]),
    );

  return { before: on('before'), after: on('after') };
};

export const indexedFacts = (
  diff: Diff,
  index: SymbolIndex,
  testing: (path: string) => boolean = () => false,
): IndexedFacts => {
  const files = bySide(index.files);
  const fileAt = (side: SourceSide, path: string) =>
    files[side].get(path) ?? null;
  const changed = new Map<IndexedFile, Map<number, HunkId>>();
  const touched = new Map<string, { hunk: HunkId; lines: number[] }[]>();
  const covered = new Set<HunkId>();

  for (const file of diff.files) {
    for (const hunk of file.hunks) {
      const lines = changedLinesOf(hunk);
      const before = file.previousPath ?? file.path;

      const place = {
        hunk: hunk.id,
        lines: lines.added.length > 0 ? lines.added : [hunk.newStart],
      };
      const places = touched.get(file.path);

      if (places) {
        places.push(place);
      } else {
        touched.set(file.path, [place]);
      }
      const sides: [SourceSide, string, number[]][] = [
        ['after', file.path, lines.added],
        ['before', before, lines.removed],
      ];

      for (const [side, path, numbers] of sides) {
        const indexed = fileAt(side, path);

        if (!indexed) {
          continue;
        }

        const lineHunks = changed.get(indexed) ?? new Map<number, HunkId>();

        for (const line of numbers) {
          lineHunks.set(line, hunk.id);
        }
        changed.set(indexed, lineHunks);
        covered.add(hunk.id);
      }
    }
  }

  const hunkAt = (file: IndexedFile, line: number): HunkId | null =>
    changed.get(file)?.get(line) ?? null;
  const namesIn = new Map<IndexedFile, Map<string, IndexedSymbol[]>>();
  const symbolsNamed = (
    file: IndexedFile,
    name: string,
  ): readonly IndexedSymbol[] => {
    const names =
      namesIn.get(file) ?? groupedBy(file.symbols, (symbol) => symbol.name);

    namesIn.set(file, names);
    return names.get(name) ?? [];
  };
  const pathsAfter = new Map([
    ...diff.files.flatMap((each) =>
      each.status === 'deleted' ? [] : [[each.path, each.path] as const],
    ),
    ...diff.files.flatMap((each) =>
      nonEmpty(each.previousPath)
        ? [[each.previousPath, each.path] as const]
        : [],
    ),
  ]);
  const containers = new Map<IndexedSymbol, string | null>();
  const containerIn = (file: IndexedFile, symbol: IndexedSymbol) => {
    if (!containers.has(symbol)) {
      containers.set(symbol, containerOf(file, symbol));
    }
    return containers.get(symbol) ?? null;
  };
  const definedAfter = (before: IndexedFile, symbol: IndexedSymbol) => {
    const afterPath = pathsAfter.get(before.path);
    const after = afterPath === undefined ? null : fileAt('after', afterPath);

    if (afterPath !== undefined && !after) {
      return true;
    }
    const container = containerIn(before, symbol);

    return (
      after?.symbols.some(
        (each) =>
          each.name === symbol.name &&
          kindGroupOf(each.kind) === kindGroupOf(symbol.kind) &&
          containerIn(after, each) === container,
      ) === true
    );
  };
  const kept = new Map<IndexedSymbol, boolean>();
  const stillDefined = (before: IndexedFile, symbol: IndexedSymbol) => {
    const known = kept.get(symbol);

    if (known !== undefined) {
      return known;
    }

    const defined = definedAfter(before, symbol);
    kept.set(symbol, defined);
    return defined;
  };

  const defines = new Map<HunkId, Set<string>>();
  const outside = new Map<HunkId, Set<string>>();
  const links = new Map<string, UsageLink>();
  const tests = new Map<string, SymbolLink>();
  const methodEntries: {
    key: string;
    file: IndexedFile;
    symbol: IndexedSymbol;
    hunk: HunkId;
  }[] = [];

  for (const file of index.files) {
    for (const symbol of file.symbols) {
      const hunk = hunkAt(file, symbol.line);

      if (hunk === null) {
        continue;
      }

      defines.set(hunk, (defines.get(hunk) ?? new Set()).add(symbol.name));

      if (symbol.kind === 'method') {
        methodEntries.push({
          key: `${file.side}:${symbol.name}`,
          file,
          symbol,
          hunk,
        });
      }
    }
  }

  const methods = groupedBy(methodEntries, (each) => each.key);

  const link = (
    file: IndexedFile,
    user: HunkId,
    target: IndexedFile,
    symbol: IndexedSymbol,
  ) => {
    const definer = hunkAt(target, symbol.line);

    if (
      definer === null ||
      definer === user ||
      (!testing(file.path) && testing(target.path)) ||
      (target.side === 'before' && stillDefined(target, symbol))
    ) {
      return;
    }

    const [kind, from, to] =
      file.side === 'after'
        ? (['uses', user, definer] as const)
        : (['removes', definer, user] as const);
    const because = symbol.name;

    links.set(`${kind}:${from}>${to}:${because}`, {
      kind,
      from,
      to,
      because,
    });
  };

  const cover = (
    file: IndexedFile,
    user: HunkId,
    target: IndexedFile,
    symbol: IndexedSymbol,
  ) => {
    if (
      file.side !== 'after' ||
      target.side !== 'after' ||
      !testing(file.path) ||
      testing(target.path)
    ) {
      return;
    }

    const because = target.path.split('/').pop() ?? target.path;

    for (const { hunk, lines } of touched.get(target.path) ?? []) {
      if (
        hunk !== user &&
        lines.some((line) => line >= symbol.line && line <= symbol.endLine)
      ) {
        tests.set(`${user}>${hunk}`, { from: user, to: hunk, because });
      }
    }
  };

  const linkImported = (
    file: IndexedFile,
    user: HunkId,
    imported: IndexedImport,
    name: string,
  ) => {
    for (const path of imported.resolved) {
      const target = fileAt(file.side, path);

      for (const symbol of target?.symbols ?? []) {
        if (target && symbol.kind !== 'route' && exposes(symbol, name)) {
          link(file, user, target, symbol);
          cover(file, user, target, symbol);
        }
      }
    }
  };

  const note = (user: HunkId, imported: IndexedImport, name: string) => {
    if (!imported.project || imported.resolved.length > 0) {
      return;
    }

    const notes = outside.get(user) ?? new Set<string>();

    if (notes.size < MAX_OUTSIDE) {
      notes.add(`${name} from ${imported.specifier}`);
    }
    outside.set(user, notes);
  };

  const routes = index.files
    .filter((file) => file.side === 'after')
    .flatMap((file) =>
      file.symbols
        .filter((symbol) => symbol.kind === 'route')
        .map((symbol) => ({ file, symbol })),
    );

  for (const file of index.files) {
    const byLocal = new Map(file.imports.map((each) => [each.local, each]));
    const near = new Set([
      file.path,
      ...file.scope,
      ...file.imports.flatMap((each) => each.resolved),
    ]);

    for (const reference of file.references) {
      const user = hunkAt(file, reference.line);

      if (user === null) {
        continue;
      }

      if (reference.through === null) {
        const imported = byLocal.get(reference.name);

        if (imported) {
          linkImported(
            file,
            user,
            imported,
            imported.imported === '*' ? reference.name : imported.imported,
          );
          note(user, imported, reference.name);
          continue;
        }

        for (const path of file.scope) {
          const target = fileAt(file.side, path);

          for (const symbol of target
            ? symbolsNamed(target, reference.name)
            : []) {
            if (target && symbol.kind !== 'route' && symbol.kind !== 'method') {
              link(file, user, target, symbol);
            }
          }
        }
        continue;
      }

      const through = byLocal.get(reference.through);

      if (through) {
        linkImported(file, user, through, reference.name);
        note(user, through, `${reference.through}.${reference.name}`);
        continue;
      }

      const candidates = (
        methods.get(`${file.side}:${reference.name}`) ?? []
      ).filter((each) => near.has(each.file.path));
      const definers = new Set(candidates.map((each) => each.hunk));

      if (
        reference.name.length < MIN_MEMBER_NAME ||
        definers.size === 0 ||
        definers.size > MAX_MEMBER_DEFINERS
      ) {
        continue;
      }

      for (const candidate of candidates) {
        link(file, user, candidate.file, candidate.symbol);
      }
    }

    if (file.side !== 'after') {
      continue;
    }

    for (const used of file.routeUses) {
      const user = hunkAt(file, used.line);

      if (user === null) {
        continue;
      }

      for (const route of routes) {
        if (routeMatches(route.symbol.name, used.path)) {
          link(file, user, route.file, route.symbol);
        }
      }
    }
  }

  const listed = (map: Map<HunkId, Set<string>>) =>
    new Map([...map.entries()].map(([hunk, names]) => [hunk, [...names]]));

  return {
    covered,
    defines: listed(defines),
    outside: listed(outside),
    links: [...links.values()],
    tests: [...tests.values()],
  };
};

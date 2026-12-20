// oxlint-disable no-console -- a command-line tool reports on the terminal
// Finds SQL written as text, tagged or not, that names a table another context owns.
// The table-ownership architecture test covers `sql` tags and Drizzle schemas; this also reads plain strings and templates handed to a query.
// Limit: it reads each literal on its own, so SQL concatenated from pieces, or a table name in a `${}` placeholder, is not seen.
// A clean run is no proof that such SQL does not exist.
// Known ones stay in arch/raw-sql.known.json, each with a finding or reason; a new one or a stale entry fails.
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import * as ts from 'typescript/ast';

import {
  descendants,
  type SourceFile,
  sourceFiles,
} from '../test/architecture/source-index';
import {
  ownerOfPath,
  ownerOfTable,
  RAW_TABLE,
  TABLE_NAMES,
} from '../test/architecture/table-ownership';

const BASELINE = join(resolve(__dirname, '..'), 'arch', 'raw-sql.known.json');

// Text shaped like a statement, so prose such as "from task" in a prompt is no match.
const STATEMENT =
  /\b(?:select|with)\b[\s\S]*\bfrom\b|\binsert\s+into\b|\bupdate\b[\s\S]*\bset\b|\bdelete\s+from\b/i;

type Known = { readonly key: string; readonly tag: string };

const isKnown = (value: unknown): value is Known =>
  typeof value === 'object' &&
  value !== null &&
  'key' in value &&
  typeof value.key === 'string' &&
  'tag' in value &&
  typeof value.tag === 'string' &&
  value.tag.trim() !== '';

const textOf = (node: ts.Node): string | null => {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return node.text;
  }

  return ts.isTemplateExpression(node)
    ? [
        node.head.text,
        ...node.templateSpans.map((span) => span.literal.text),
      ].join(' ')
    : null;
};

const foreignTablesIn = (file: SourceFile): string[] => {
  const owner = ownerOfPath(file.path);

  return descendants(
    file.tree,
    (node): node is ts.Node => textOf(node) !== null,
  )
    .map((node) => textOf(node) ?? '')
    .filter((text) => STATEMENT.test(text))
    .flatMap((text) =>
      [...text.matchAll(RAW_TABLE)].flatMap(([, name]) => {
        const tableOwner = TABLE_NAMES.has(name) ? ownerOfTable(name) : null;

        return tableOwner !== null && tableOwner !== owner
          ? [`${file.path}: names ${name} of ${tableOwner} in SQL text`]
          : [];
      }),
    );
};

const main = (): void => {
  const parsed: unknown = JSON.parse(readFileSync(BASELINE, 'utf8'));
  const known = Array.isArray(parsed) ? parsed : [];
  const untagged = known.filter((entry) => !isKnown(entry));
  const keys = new Set(known.filter(isKnown).map((entry) => entry.key));
  const found = new Set(sourceFiles().flatMap(foreignTablesIn));
  const problems = [
    ...untagged.map(
      (entry) =>
        `${JSON.stringify(entry)} in arch/raw-sql.known.json needs a key and a tag`,
    ),
    ...[...found]
      .filter((key) => !keys.has(key))
      .map(
        (key) =>
          `${key}. Read another context's data through its port, not its tables.`,
      ),
    ...[...keys]
      .filter((key) => !found.has(key))
      .map((key) => `${key} is fixed: remove it from arch/raw-sql.known.json`),
  ];

  for (const problem of problems) {
    console.error(`raw SQL: ${problem}`);
  }

  if (problems.length > 0) {
    process.exit(1);
  }

  console.log(`raw SQL: no new foreign table in SQL text (${keys.size} known)`);
};

main();

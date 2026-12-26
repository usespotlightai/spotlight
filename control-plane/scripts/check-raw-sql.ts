// oxlint-disable no-console -- a command-line tool reports on the terminal
// Finds SQL written as text, tagged or not, that names a table another context owns.
// The table-ownership architecture test covers `sql` tags and Drizzle schemas; this also reads plain strings and templates handed to a query.
// Limit: it reads each literal on its own, so SQL concatenated from pieces, or a table name in a `${}` placeholder, is not seen.
// A clean run is no proof that such SQL does not exist.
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

// Text shaped like a statement, so prose such as "from task" in a prompt is no match.
const STATEMENT =
  /\b(?:select|with)\b[\s\S]*\bfrom\b|\binsert\s+into\b|\bupdate\b[\s\S]*\bset\b|\bdelete\s+from\b/i;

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
  const found = new Set(sourceFiles().flatMap(foreignTablesIn));

  for (const key of found) {
    console.error(
      `raw SQL: ${key}. Read another context's data through its port, not its tables.`,
    );
  }

  if (found.size > 0) {
    process.exit(1);
  }

  console.log('raw SQL: no foreign table in SQL text');
};

main();

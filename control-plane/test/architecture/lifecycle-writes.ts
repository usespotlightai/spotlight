import ts from 'typescript';

import {
  descendants,
  importsOf,
  type SourceFile,
  sourceFiles,
  withoutExtension,
} from './source-index';
import type { Violation } from './violation';

const DOMAIN_MODELS =
  /^contexts\/[^/]+\/domain\/(aggregates|entities|value-objects)\//;

const STATE_FIELDS: ReadonlySet<string> = new Set(['state', 'status', 'kind']);

const usesALifecycle = (file: SourceFile): boolean =>
  importsOf(file).some((imported) =>
    /\/domain\/lifecycles\//.test(imported.target),
  );

const nameOf = (property: ts.ObjectLiteralElementLike): string | null =>
  ts.isPropertyAssignment(property) &&
  (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name))
    ? property.name.text
    : null;

const literalStatesIn = (
  literal: ts.ObjectLiteralExpression,
): readonly ts.PropertyAssignment[] =>
  literal.properties.flatMap((property) => {
    if (!ts.isPropertyAssignment(property)) {
      return [];
    }

    const name = nameOf(property);

    if (name !== null && STATE_FIELDS.has(name)) {
      return ts.isStringLiteralLike(property.initializer) ? [property] : [];
    }

    return ts.isObjectLiteralExpression(property.initializer)
      ? literalStatesIn(property.initializer)
      : [];
  });

const isWithCall = (node: ts.Node): node is ts.CallExpression =>
  ts.isCallExpression(node) &&
  ts.isPropertyAccessExpression(node.expression) &&
  node.expression.name.text === 'with';

const writesIn = (file: SourceFile): Violation[] =>
  DOMAIN_MODELS.test(file.path) && usesALifecycle(file)
    ? descendants(file.tree, isWithCall).flatMap((call) =>
        call.arguments
          .filter(ts.isObjectLiteralExpression)
          .flatMap(literalStatesIn)
          .map((property) => ({
            key: `${withoutExtension(file.path)}: writes ${property.getText()} past its lifecycle`,
            at: `${file.path}:${file.tree.getLineAndCharacterOfPosition(property.getStart()).line + 1}`,
          })),
      )
    : [];

export const lifecycleWritesIn = writesIn;

export const lifecycleWriteViolations = (): Violation[] =>
  sourceFiles('contexts').flatMap(writesIn);

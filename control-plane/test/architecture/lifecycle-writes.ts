import ts from 'typescript';

import {
  descendants,
  type SourceFile,
  sourceFile,
  sourcePaths,
  withoutExtension,
} from './source-index';
import type { Violation } from './violation';

const DOMAIN_MODELS =
  /^contexts\/[^/]+\/domain\/(aggregates|entities|value-objects)\//;

const STATE_FIELDS: ReadonlySet<string> = new Set(['state', 'status', 'kind']);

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

const isStatic = (member: ts.ClassElement): boolean =>
  ts.canHaveModifiers(member) &&
  (ts.getModifiers(member) ?? []).some(
    (modifier) => modifier.kind === ts.SyntaxKind.StaticKeyword,
  );

const inAnInstanceMember = (node: ts.Node): boolean => {
  let current: ts.Node = node;

  while (!ts.isClassLike(current.parent)) {
    if (ts.isSourceFile(current.parent)) {
      return false;
    }

    current = current.parent;
  }

  return (
    ts.isClassElement(current) &&
    !ts.isConstructorDeclaration(current) &&
    !isStatic(current)
  );
};

const isStateWrite = (
  node: ts.Node,
): node is ts.CallExpression | ts.NewExpression =>
  isWithCall(node) || (ts.isNewExpression(node) && inAnInstanceMember(node));

const literalsPassedTo = (
  call: ts.CallExpression | ts.NewExpression,
): readonly ts.ObjectLiteralExpression[] => {
  const passed: readonly ts.Expression[] = call.arguments ?? [];

  return passed.filter(ts.isObjectLiteralExpression);
};

const writesIn = (file: SourceFile): Violation[] =>
  DOMAIN_MODELS.test(file.path)
    ? descendants(file.tree, isStateWrite).flatMap((call) =>
        literalsPassedTo(call)
          .flatMap(literalStatesIn)
          .map((property) => ({
            key: `${withoutExtension(file.path)}: writes ${property.getText()} past its lifecycle`,
            at: `${file.path}:${file.tree.getLineAndCharacterOfPosition(property.getStart()).line + 1}`,
          })),
      )
    : [];

export const lifecycleWritesIn = writesIn;

export const lifecycleWriteViolations = (): Violation[] =>
  sourcePaths('contexts')
    .filter((path) => DOMAIN_MODELS.test(path))
    .map(sourceFile)
    .flatMap(writesIn);

import { posix } from 'node:path';

import type {
  ParsedAttribute,
  ParsedBlock,
  ParsedBody,
} from '@platform/hcl/hcl.parse';
import { firstOf } from '@shared-kernel/domain/item-at';

export interface TerraformSource {
  readonly path: string;
  readonly body: ParsedBody;
}

interface ModuleCall {
  readonly name: string;
  readonly from: string;
  // The folder of the module it uses.
  readonly folder: string;
  readonly repeats: string | null;
}

const REPEATS = ['for_each', 'count'];

const attributeIn = (
  block: ParsedBlock,
  name: string,
): ParsedAttribute | undefined =>
  block.body.attributes.find((each) => each.name === name);

const literalIn = (block: ParsedBlock, name: string): string | null => {
  const read = attributeIn(block, name)?.read;

  return read?.kind === 'literal' && typeof read.value === 'string'
    ? read.value
    : null;
};

// A count that switches the block on or off: `var.on ? 1 : 0`, or the other way round. No other choice stands in front
// of it, and no comment that could hide one.
const isSwitch = ({ name, sourceText }: ParsedAttribute): boolean =>
  name === 'count' &&
  !/#|\/\/|\/\*|<</.test(sourceText) &&
  /^[^?:]+\?\s*(?:1\s*:\s*0|0\s*:\s*1)$/.test(
    sourceText.replace(/"(?:[^"\\]|\\.)*"/g, '""').trim(),
  );

const repeatsIn = (block: ParsedBlock): string | null =>
  REPEATS.find((each) => {
    const found = attributeIn(block, each);

    return found !== undefined && !isSwitch(found);
  }) ?? null;

const callsIn = ({ path, body }: TerraformSource): readonly ModuleCall[] =>
  body.blocks.flatMap((block) => {
    const source = block.type === 'module' ? literalIn(block, 'source') : null;

    return source !== null && /^\.\.?(?:\/|$)/.test(source)
      ? [
          {
            name: block.labels[0] ?? '',
            from: posix.dirname(path),
            folder: posix
              .join(posix.dirname(path), source)
              .replace(/(.)\/$/, '$1'),
            repeats: repeatsIn(block),
          },
        ]
      : [];
  });

const severalCalls = (
  folder: string,
  calls: readonly ModuleCall[],
  followed: readonly string[] = [],
): string | null => {
  const here = calls.filter((each) => each.folder === folder);
  const only = firstOf(here);

  if (!only || followed.includes(folder)) {
    return null;
  }

  return here.length > 1
    ? `is in a Terraform module that is used ${here.length} times`
    : only.repeats === null
      ? severalCalls(only.from, calls, [...followed, folder])
      : `is in a Terraform module, and \`module.${only.name}\` calls that module with \`${only.repeats}\``;
};

/** Why the block of a resource stands for more than one of them; null when Spotlight sees no reason. */
export const severalInstances = (
  { path, block }: { readonly path: string; readonly block: ParsedBlock },
  // Every Terraform file that was read: those of the module, and those of the folders in it.
  sources: readonly TerraformSource[],
): string | null => {
  const repeats = repeatsIn(block);

  return repeats === null
    ? severalCalls(posix.dirname(path), sources.flatMap(callsIn))
    : `uses \`${repeats}\``;
};

const OVERRIDE = /(?:^|_)override\.tf$/;

/** Whether Terraform lays the file over the others of its folder. */
export const isOverride = (path: string): boolean =>
  OVERRIDE.test(posix.basename(path));

/** The override file that sets one of the names in the resource again, so that what the resource says does not count. */
export const overriding = (
  resource: ParsedBlock,
  names: readonly string[],
  module: readonly TerraformSource[],
): { readonly path: string; readonly name: string } | null => {
  for (const { path, body } of module) {
    for (const block of isOverride(path) ? body.blocks : []) {
      if (
        block.type === 'resource' &&
        block.labels.join('.') === resource.labels.join('.')
      ) {
        const name = names.find(
          (each) =>
            attributeIn(block, each) !== undefined ||
            block.body.blocks.some(
              ({ type, labels }) =>
                type === each || (type === 'dynamic' && labels[0] === each),
            ),
        );

        if (name !== undefined) {
          return { path, name };
        }
      }
    }
  }

  return null;
};

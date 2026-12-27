import {
  type ChangeStack,
  type DiffFile,
  type DiffHunk,
  layerAt,
  layersOf,
  type StackLayer,
} from '@/lib/change-stack';

type KeyOf = (file: DiffFile, hunk: DiffHunk) => string;

const byId: KeyOf = (_, hunk) => hunk.id;

const byChangedLines: KeyOf = (file, hunk) =>
  [
    file.path,
    ...hunk.patch.split('\n').filter((line) => /^[-+]/.test(line)),
  ].join('\n');

const byPath: KeyOf = (file) => file.path;

const keysOf = (
  stack: ChangeStack,
  layer: StackLayer,
  keyOf: KeyOf,
): ReadonlySet<string> => {
  const placed = new Set(layer.hunks.map((each) => each.hunk));

  return new Set(
    stack.files.flatMap((file) =>
      file.hunks
        .filter((hunk) => placed.has(hunk.id))
        .map((hunk) => keyOf(file, hunk)),
    ),
  );
};

const sharingMost = (
  before: ChangeStack,
  layer: StackLayer,
  after: ChangeStack,
  keyOf: KeyOf,
): StackLayer | null => {
  const wanted = keysOf(before, layer, keyOf);
  let best: StackLayer | null = null;
  let most = 0;

  for (const { layer: candidate } of layersOf(after)) {
    const shared = [...keysOf(after, candidate, keyOf)].filter((key) =>
      wanted.has(key),
    ).length;

    if (shared > most) {
      best = candidate;
      most = shared;
    }
  }

  return best;
};

/**
 * The layer of `after` that holds what the layer `id` of `before` holds. A layer id is only a position, so another
 * draft can give the same id to other changes.
 */
export const followedLayer = (
  before: ChangeStack,
  id: string | null,
  after: ChangeStack,
): string | null => {
  const read = layerAt(before, id)?.layer;

  if (!read || before === after) {
    return id;
  }

  const followed =
    sharingMost(
      before,
      read,
      after,
      before.id === after.id ? byId : byChangedLines,
    ) ?? sharingMost(before, read, after, byPath);

  if (!followed) {
    return null;
  }

  return layerAt(after, id)?.layer.id === followed.id ? id : followed.id;
};

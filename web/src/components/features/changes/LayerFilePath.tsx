import type { DiffFile } from '@/lib/change-stack';
import { fileName } from '@/lib/changes';

export function LayerFilePath({ path }: Pick<DiffFile, 'path'>) {
  const name = fileName(path);

  return (
    <span title={path} className="flex min-w-0 font-medium text-foreground">
      <span className="min-w-0 truncate">
        {path.slice(0, path.length - name.length)}
      </span>
      <span className="max-w-full shrink-0 truncate">{name}</span>
    </span>
  );
}

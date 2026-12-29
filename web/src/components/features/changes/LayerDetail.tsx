import { ArrowLeft, ArrowRight } from 'lucide-react';
import { useRef, useState } from 'react';
import { flushSync } from 'react-dom';

import { LayerFileCard } from '@/components/features/changes/LayerFileCard';
import { LayerQuestions } from '@/components/features/changes/LayerQuestions';
import { Button } from '@/components/ui/button';
import { useScrollToTopOn } from '@/hooks/useScrollToTopOn';
import {
  type ChangeStack,
  type CitedPlace,
  filesOf,
  type LayerFile,
  type LocatedLayer,
  layersOf,
  linesOf,
} from '@/lib/change-stack';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';

type LayerDetailProps = {
  stack: ChangeStack;
  located: LocatedLayer;
  visit: number;
  onPick: (layerId: string) => void;
};

interface CollapsedFiles {
  readonly visit: number;
  readonly paths: ReadonlySet<string>;
}

const TOO_LARGE = 800;

const pathsToCollapse = (
  located: LocatedLayer,
  files: readonly LayerFile[],
): ReadonlySet<string> =>
  new Set(
    files
      .filter(
        (placed) =>
          located.cohort.kind === 'incidental' ||
          linesOf(placed.hunks) > TOO_LARGE,
      )
      .map((placed) => placed.file.path),
  );

export function LayerDetail({
  stack,
  located,
  visit,
  onPick,
}: LayerDetailProps) {
  const { layer } = located;
  const layers = layersOf(stack);
  const at = layers.findIndex((each) => each.layer.id === layer.id);
  const previous = at > 0 ? layers.at(at - 1) : undefined;
  const next = layers.at(at + 1);
  const files = filesOf(stack, layer);
  const content = useRef<HTMLDivElement>(null);
  const [collapsedFiles, setCollapsedFiles] = useState<CollapsedFiles>(() => ({
    visit,
    paths: pathsToCollapse(located, files),
  }));
  const collapsed =
    collapsedFiles.visit === visit
      ? collapsedFiles.paths
      : pathsToCollapse(located, files);

  // Because the pane remains mounted between layers, each layer must set its collapsed files again.
  if (collapsedFiles.visit !== visit) {
    setCollapsedFiles({ visit, paths: collapsed });
  }

  useScrollToTopOn(visit);

  const allCollapsed =
    files.length > 0 &&
    files.every((placed) => collapsed.has(placed.file.path));

  const setCollapsedPaths = (paths: ReadonlySet<string>) =>
    setCollapsedFiles({ visit, paths });

  const toggle = (path: string) => {
    const next = new Set(collapsed);
    if (!next.delete(path)) {
      next.add(path);
    }
    setCollapsedPaths(next);
  };

  const reveal = (place: CitedPlace) => {
    if (nonEmpty(place.layerId) && place.layerId !== layer.id) {
      onPick(place.layerId);
      return;
    }

    const next = new Set(collapsed);
    next.delete(place.path);
    flushSync(() => setCollapsedPaths(next));

    content.current
      ?.querySelector(`article[aria-label="${CSS.escape(place.path)}"]`)
      ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div
      ref={content}
      className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-4 py-5 @md/pane:px-6 @xl/pane:px-8 @xl/pane:py-8"
    >
      <header className="flex flex-col gap-2">
        <h2 className="break-words font-medium text-foreground text-lg">
          {layer.title}
        </h2>
        <p className="break-words text-muted-foreground text-sm">
          {layer.summary}
        </p>
      </header>

      <section
        aria-label={t('changes.layerDetail.files')}
        className="flex flex-col gap-3"
      >
        {files.length > 1 && (
          <div className="flex justify-end">
            <Button
              variant="ghost"
              size="sm"
              className="text-muted-foreground"
              onClick={() =>
                setCollapsedPaths(
                  new Set(
                    allCollapsed ? [] : files.map((placed) => placed.file.path),
                  ),
                )
              }
            >
              {allCollapsed
                ? t('changes.layerDetail.expandAll')
                : t('changes.layerDetail.collapseAll')}
            </Button>
          </div>
        )}

        {files.map((placed) => (
          <LayerFileCard
            key={placed.file.path}
            placed={placed}
            open={!collapsed.has(placed.file.path)}
            onToggle={() => toggle(placed.file.path)}
          />
        ))}
      </section>

      <LayerQuestions stack={stack} layer={layer} onReveal={reveal} />

      <nav
        aria-label={t('changes.layerDetail.layers')}
        className="flex items-center justify-between gap-2"
      >
        {previous !== undefined ? (
          <Button
            variant="outline"
            title={previous.layer.title}
            className="min-w-0 max-w-1/2"
            onClick={() => onPick(previous.layer.id)}
          >
            <ArrowLeft aria-hidden />
            <span className="truncate">{previous.layer.title}</span>
          </Button>
        ) : (
          <span />
        )}

        {next !== undefined && (
          <Button
            variant="outline"
            title={next.layer.title}
            className="min-w-0 max-w-1/2"
            onClick={() => onPick(next.layer.id)}
          >
            <span className="truncate">{next.layer.title}</span>
            <ArrowRight aria-hidden />
          </Button>
        )}
      </nav>
    </div>
  );
}

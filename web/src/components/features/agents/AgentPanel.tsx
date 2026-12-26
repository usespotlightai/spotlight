import type { CSSProperties, ReactNode, RefObject } from 'react';

import {
  ARTIFACT_PANE,
  DETAILS_PANE,
  PANEL_ROOM,
} from '@/components/features/agents/agent-panel';
import { PANE_CARD } from '@/components/shared/pane-card';
import { PaneHandle } from '@/components/shell/layout/PaneHandle';
import { usePaneSwap } from '@/hooks/usePaneSwap';
import { usePaneWidth } from '@/hooks/usePaneWidth';
import {
  AGENT_PANE_SLOT,
  type AgentView,
  DETAILS_VIEW,
  viewKey,
} from '@/lib/agent-view';
import { cn } from '@/lib/utils';

const MOVES = 'duration-240 ease-in-out motion-reduce:transition-none';

type AgentPanelProps = {
  ref: RefObject<HTMLElement | null>;
  label: string;
  // The last is on show. The others keep their place and their text.
  views: readonly AgentView[];
  shownBeside: boolean;
  // Where there is no room beside the conversation.
  shownOver: boolean;
  children: (view: AgentView) => ReactNode;
};

/**
 * The panel of an agent's page. It stays while what is in it changes, so the
 * conversation beside it stands still.
 */
export function AgentPanel({
  ref,
  label,
  views,
  shownBeside,
  shownOver,
  children,
}: AgentPanelProps) {
  const view = views.at(-1) ?? DETAILS_VIEW;
  const { paneRef: detailsRef, ...details } = usePaneWidth({
    ...DETAILS_PANE,
    edge: 'left',
    property: '--details-w',
  });
  const { paneRef: artifactRef, ...artifact } = usePaneWidth({
    ...ARTIFACT_PANE,
    edge: 'left',
    property: '--artifact-w',
  });
  const inArtifact = view.kind === 'artifact';
  const { resizing, handleProps } = inArtifact ? artifact : details;
  const { leaving, back } = usePaneSwap(view, views.length);
  const current = viewKey(view);
  const layers = new Map(
    [DETAILS_VIEW, ...views, ...(leaving ? [leaving] : [])].map((each) => [
      viewKey(each),
      each,
    ]),
  );
  // Set here as well, so the panel does not grow to its width when the page loads.
  const widths: CSSProperties & Record<`--${string}`, string> = {
    '--details-w': `${details.width}px`,
    '--artifact-w': `${artifact.width}px`,
    '--panel-w': inArtifact ? 'var(--artifact-w)' : 'var(--details-w)',
  };

  return (
    <>
      <div
        aria-hidden
        className={cn(
          'pointer-events-none absolute inset-0 z-20 bg-background/60 transition-opacity @4xl/pane:hidden',
          MOVES,
          !shownOver && 'opacity-0',
        )}
      />
      <aside
        ref={(node) => {
          ref.current = node;
          detailsRef.current = node;
          artifactRef.current = node;
        }}
        aria-label={label}
        data-slot={AGENT_PANE_SLOT}
        style={widths}
        className={cn(
          'shrink-0 overflow-hidden',
          '@4xl/pane:relative @4xl/pane:max-w-[calc(100cqw-24rem)] @4xl/pane:[--shown-w:min(var(--panel-w),calc(100cqw-24rem))]',
          '@max-4xl/pane:absolute @max-4xl/pane:inset-y-0 @max-4xl/pane:right-0 @max-4xl/pane:z-30 @max-4xl/pane:w-(--shown-w) @max-4xl/pane:[--shown-w:min(var(--panel-w),100cqw)]',
          !resizing && cn('transition-[width,translate,visibility]', MOVES),
          shownBeside
            ? '@4xl/pane:w-(--shown-w)'
            : '@4xl/pane:invisible @4xl/pane:w-0',
          !shownOver &&
            '@max-4xl/pane:invisible @max-4xl/pane:translate-x-full',
        )}
      >
        <div
          className={cn(
            PANEL_ROOM,
            'h-full w-(--shown-w)',
            !resizing && cn('transition-[width]', MOVES),
          )}
        >
          <div className={cn(PANE_CARD, 'relative min-h-0 flex-1')}>
            {[...layers].map(([key, each]) => {
              const on = key === current;
              const goes = leaving !== null && key === viewKey(leaving);

              return (
                <div
                  key={key}
                  data-current={on || undefined}
                  inert={!on}
                  className={cn(
                    // As wide as the panel will be, so no text moves while it gets there. The
                    // timing below is for the animation, or it would also delay the focus.
                    'transition-none absolute inset-y-0 left-0 flex w-[calc(var(--shown-w)-21px)] flex-col',
                    !on && !goes && 'invisible',
                    goes &&
                      'animate-out fade-out-0 fill-mode-forwards duration-80 motion-reduce:hidden',
                    on &&
                      leaving !== null &&
                      cn(
                        'animate-in fade-in-0 fill-mode-backwards delay-60 duration-160 ease-out motion-reduce:animate-none',
                        back ? 'slide-in-from-left-3' : 'slide-in-from-right-3',
                      ),
                  )}
                >
                  {children(each)}
                </div>
              );
            })}
          </div>
        </div>

        <PaneHandle
          {...handleProps}
          edge="left"
          resizing={resizing}
          className="inset-y-2 left-2 @max-4xl/pane:hidden"
        />
      </aside>
    </>
  );
}

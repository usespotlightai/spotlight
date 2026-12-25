import { CornerDownRight } from 'lucide-react';

import {
  HOST_COLUMNS,
  HOST_ROW,
  HOST_ROW_HOVER,
} from '@/components/features/runners/columns';
import { HarnessLogos } from '@/components/features/runners/HarnessLogos';
import { HiddenRunTitle } from '@/components/features/runners/HiddenRunTitle';
import { ImagePill } from '@/components/features/runners/ImagePill';
import { StatusDot } from '@/components/features/runners/StatusDot';
import { TrailLink } from '@/components/shell/layout/TrailLink';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import {
  type ActiveRunner,
  formatRun,
  harnessesOf,
  hiddenFromViewer,
  hiddenRunTip,
  leasedRunPath,
  type NamedHarness,
  runnerStatus,
} from '@/lib/runner';
import { since } from '@/lib/since';
import { cn } from '@/lib/utils';

type RunnerRowProps = {
  slug: string;
  runner: ActiveRunner;
  slots?: number;
  harnesses: readonly NamedHarness[] | undefined;
};

export function RunnerRow({ slug, runner, slots, harnesses }: RunnerRowProps) {
  const label = formatRun(runner.currentRun);
  const path = leasedRunPath(slug, runner.currentRun);

  return (
    <li
      data-slot="runner-row"
      className={cn(HOST_ROW, HOST_ROW_HOVER, HOST_COLUMNS)}
    >
      <span className="col-span-2 flex min-w-0 items-center gap-1.5 pl-1">
        <CornerDownRight aria-hidden className="size-3.5 shrink-0 text-faint" />
        {nonEmpty(path) ? (
          <TrailLink
            to={path}
            title={label}
            className="truncate rounded-sm text-foreground underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
          >
            {label}
          </TrailLink>
        ) : runner.currentRun && hiddenFromViewer(runner.currentRun) ? (
          <HiddenRunTitle tip={hiddenRunTip(runner.currentRun)} />
        ) : (
          <span title={label} className="truncate text-muted-foreground">
            {label}
          </span>
        )}
      </span>

      <StatusDot tone={runner.currentRun ? 'busy' : 'ready'}>
        {runnerStatus(runner)}
      </StatusDot>

      <span className="truncate text-muted-foreground text-xs tabular-nums">
        {slots}
      </span>

      <span className="flex min-w-0">
        {nonEmpty(runner.image) && (
          <ImagePill image={runner.image} title={runner.image} />
        )}
      </span>

      <HarnessLogos harnesses={harnessesOf(runner.harnesses, harnesses)} />

      <span />

      <span className="truncate text-right text-muted-foreground text-xs tabular-nums">
        {t('runners.runnerRow.startedStartedAt', {
          startedAt: since(runner.startedAt),
        })}
      </span>
    </li>
  );
}

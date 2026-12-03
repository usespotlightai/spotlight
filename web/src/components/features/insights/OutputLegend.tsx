type OutputLegendProps = {
  priced: boolean;
  changed: boolean;
};

export function OutputLegend({ priced, changed }: OutputLegendProps) {
  return (
    <figcaption className="flex flex-wrap items-center gap-3 text-muted-foreground text-xs">
      {priced && (
        <span className="flex items-center gap-1">
          <span aria-hidden className="h-0.5 w-3 bg-chart-line" />
          Spend, right axis
        </span>
      )}
      <span className="flex items-center gap-1">
        <span aria-hidden className="size-2 rounded-sm bg-chart-bar-quiet" />
        PRs merged, left axis
      </span>
      {changed && (
        <span className="flex items-center gap-1">
          <span
            aria-hidden
            className="mx-0.5 size-2 rotate-45 rounded-[1px] bg-foreground/70"
          />
          Config change, below the chart
        </span>
      )}
    </figcaption>
  );
}

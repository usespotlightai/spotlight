export function AlertChartEmpty({ deleted }: { deleted: boolean }) {
  return (
    <p
      data-slot="alert-chart-empty"
      className="text-muted-foreground text-xs leading-5"
    >
      {deleted
        ? 'The runs behind this alert are deleted.'
        : 'No run behind this alert has a reading.'}
    </p>
  );
}

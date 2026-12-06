export function ChatRunFailed({ reason }: { reason: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="font-medium text-destructive">Run failed</span>
      <span className="whitespace-pre-wrap break-words text-muted-foreground">
        {reason}
      </span>
    </div>
  );
}

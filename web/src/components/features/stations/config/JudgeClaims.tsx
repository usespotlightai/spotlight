import { cn } from '@/lib/utils';

export function JudgeClaims({ claims }: { claims: readonly string[] }) {
  return (
    <ol
      data-slot="judge-claims"
      className={cn(
        'flex list-decimal flex-col gap-1 text-foreground text-sm leading-5 marker:text-muted-foreground marker:tabular-nums',
        claims.length < 10 ? 'pl-4' : 'pl-7',
      )}
    >
      {claims.map((claim, at) => (
        <li
          // oxlint-disable-next-line react/no-array-index-key -- the position of a claim in the judge's list identifies it
          key={at}
          data-slot="judge-claim"
        >
          {claim}
        </li>
      ))}
    </ol>
  );
}

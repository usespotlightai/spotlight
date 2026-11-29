import type { CSSProperties } from 'react';

export function JudgeClaims({ claims }: { claims: readonly string[] }) {
  const markerDigits: CSSProperties & Record<`--${string}`, string> = {
    '--marker-digits': String(String(claims.length).length),
  };

  return (
    <ol
      data-slot="judge-claims"
      className="flex list-decimal flex-col gap-1 pl-[calc(1rem+(var(--marker-digits)-1)*1ch)] text-foreground text-sm leading-5 marker:text-muted-foreground marker:tabular-nums"
      style={markerDigits}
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

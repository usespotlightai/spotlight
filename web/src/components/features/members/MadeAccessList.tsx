import type { ReactNode } from 'react';

import { Checkbox } from '@/components/ui/checkbox';
import {
  type MadeAccess,
  tokensHeading,
  trustsHeading,
} from '@/lib/member-access';
import { describeExpiry, describeScopes } from '@/lib/token';

type MadeAccessListProps = {
  name: string;
  made: MadeAccess;
  kept: ReadonlySet<string>;
  disabled: boolean;
  onKeep: (tokenId: string, keep: boolean) => void;
};

export function MadeAccessList({
  name,
  made,
  kept,
  disabled,
  onKeep,
}: MadeAccessListProps) {
  return (
    <>
      {made.tokens.length > 0 && (
        <Made
          title={tokensHeading(name, made.tokens.length)}
          about="Anyone who has a copy can keep using it. If your CI uses one, it stops until you give it a new token."
        >
          {made.tokens.map((token) => (
            <li key={token.id}>
              <label
                htmlFor={`revoke-${token.id}`}
                className="flex items-start gap-2"
              >
                <Checkbox
                  id={`revoke-${token.id}`}
                  aria-label={`Revoke ${token.name}`}
                  checked={!kept.has(token.id)}
                  disabled={disabled}
                  onCheckedChange={(checked) => onKeep(token.id, !checked)}
                  className="mt-0.5"
                />
                <span className="min-w-0">
                  Revoke <Name>{token.name}</Name>
                  <About>
                    {describeScopes(token.scopes)} ·{' '}
                    {describeExpiry(token.expiresAt)}
                  </About>
                </span>
              </label>
            </li>
          ))}
        </Made>
      )}

      {made.trusts.length > 0 && (
        <Made
          title={trustsHeading(name, made.trusts.length)}
          about="It keeps giving tokens to this workload. Check that the workload is yours."
        >
          {made.trusts.map((trust) => (
            <li key={trust.id}>
              <Name>{trust.key}</Name>
              <About>{trust.subject}</About>
            </li>
          ))}
        </Made>
      )}
    </>
  );
}

type MadeProps = { title: string; about: string; children: ReactNode };

function Made({ title, about, children }: MadeProps) {
  return (
    <section className="flex flex-col gap-2 text-sm">
      <div>
        <h3 className="font-medium">{title}</h3>
        <p className="text-muted-foreground">{about}</p>
      </div>
      <ul
        aria-label={title}
        className="flex max-h-48 flex-col gap-2 overflow-y-auto"
      >
        {children}
      </ul>
    </section>
  );
}

function Name({ children }: { children: string }) {
  return <span className="break-all font-mono text-xs">{children}</span>;
}

function About({ children }: { children: ReactNode }) {
  return (
    <span className="wrap-anywhere block text-muted-foreground text-xs">
      {children}
    </span>
  );
}

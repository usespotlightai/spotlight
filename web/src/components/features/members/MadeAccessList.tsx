import type { ReactNode } from 'react';

import { Translated } from '@/components/shared/Translated';
import { Checkbox } from '@/components/ui/checkbox';
import { t } from '@/lib/i18n';
import {
  type MadeAccess,
  tokensHeading,
  trustsAbout,
  trustsHeading,
} from '@/lib/member-access';
import { nonEmpty } from '@/lib/non-empty';
import { describeCreated, describeExpiry, describeScopes } from '@/lib/token';

type MadeAccessListProps = {
  name: string;
  made: MadeAccess;
  /** Whether the tokens were just read, and not only not revoked. */
  certain: boolean;
  kept: ReadonlySet<string>;
  disabled: boolean;
  onKeep: (tokenId: string, keep: boolean) => void;
};

export function MadeAccessList({
  name,
  made,
  certain,
  kept,
  disabled,
  onKeep,
}: MadeAccessListProps) {
  return (
    <>
      {made.tokens.length > 0 && (
        <Made
          title={tokensHeading(name, made.tokens.length, certain)}
          about={t('members.madeAccessList.tokensDescription')}
        >
          {made.tokens.map((token) => (
            <li key={token.id}>
              <label
                htmlFor={`revoke-${token.id}`}
                className="flex items-start gap-2"
              >
                <Checkbox
                  id={`revoke-${token.id}`}
                  aria-label={t('members.madeAccessList.revokeTokenLabel', {
                    name: token.name,
                  })}
                  aria-describedby={`use-${token.id} about-${token.id}`}
                  checked={!kept.has(token.id)}
                  disabled={disabled}
                  onCheckedChange={(checked) => onKeep(token.id, !checked)}
                  className="mt-0.5"
                />
                <span className="min-w-0">
                  <Translated
                    message="members.madeAccessList.revokeToken"
                    values={{ name: token.name }}
                    parts={{ token: <Name /> }}
                  />
                  {nonEmpty(token.description) && (
                    <About id={`use-${token.id}`}>{token.description}</About>
                  )}
                  <About id={`about-${token.id}`}>
                    {[
                      describeScopes(token.scopes),
                      describeCreated(token.issuedAt),
                      describeExpiry(token.expiresAt),
                    ].join(' · ')}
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
          about={trustsAbout(made.trusts.length)}
          focusable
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

type MadeProps = {
  title: string;
  about: string;
  /** Set where nothing inside takes the focus, so that the keyboard can scroll the list. */
  focusable?: boolean;
  children: ReactNode;
};

function Made({ title, about, focusable = false, children }: MadeProps) {
  return (
    <section className="flex flex-col gap-2 text-sm">
      <div>
        <h3 className="font-medium">{title}</h3>
        <p className="text-muted-foreground">{about}</p>
      </div>
      <ul
        aria-label={title}
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- the keyboard scrolls the list only once it has the focus
        tabIndex={focusable ? 0 : undefined}
        className="flex max-h-48 flex-col gap-2 overflow-y-auto rounded-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        {children}
      </ul>
    </section>
  );
}

function Name({ children }: { children?: ReactNode }) {
  return <span className="break-all font-mono text-xs">{children}</span>;
}

function About({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <span id={id} className="wrap-anywhere block text-muted-foreground text-xs">
      {children}
    </span>
  );
}

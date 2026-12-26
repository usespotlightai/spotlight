import { Fragment } from 'react';

import { Kbd } from '@/components/shared/shortcut/Kbd';
import { capsOf, type Keys, onMac, spokenOf } from '@/lib/commands/keys';
import { type ShortcutId, shortcutOf } from '@/lib/commands/shortcuts';
import { t } from '@/lib/i18n';
import { cn } from '@/lib/utils';

type ShortcutKeysProps = ({ id: ShortcutId } | { keys: Keys }) & {
  plain?: boolean;
  filled?: boolean;
  size?: 'sm' | 'md';
  className?: string;
};

export function ShortcutKeys({
  plain,
  filled,
  size,
  className,
  ...shown
}: ShortcutKeysProps) {
  const keys = 'id' in shown ? shortcutOf(shown.id).keys : shown.keys;
  const mac = onMac();

  return (
    <span
      data-slot="shortcut-keys"
      className={cn(
        'relative inline-flex shrink-0 items-center gap-1 text-muted-foreground',
        className,
      )}
    >
      <span className="sr-only">{spokenOf(keys, mac)}</span>
      {keys.map((chord) => (
        <Fragment key={chord}>
          {chord !== keys[0] && (
            <span aria-hidden className="text-[11px]">
              {t('shared.shortcutKeys.separator')}
            </span>
          )}
          <span aria-hidden className="contents">
            {capsOf(chord, mac).map((cap) => (
              <Kbd key={cap} plain={plain} filled={filled} size={size}>
                {cap}
              </Kbd>
            ))}
          </span>
        </Fragment>
      ))}
    </span>
  );
}

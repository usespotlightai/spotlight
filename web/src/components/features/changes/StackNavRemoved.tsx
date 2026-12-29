import type { ChangeStack } from '@/lib/change-stack';
import { t } from '@/lib/i18n';

export function StackNavRemoved({ stack }: { stack: ChangeStack }) {
  if (stack.removed.length === 0) {
    return null;
  }

  return (
    <section
      aria-label={t('changes.stackNavRemoved.title')}
      className="flex flex-col gap-2.5"
    >
      <h3 className="px-2 py-1 font-medium text-muted-foreground text-xs">
        {t('changes.stackNavRemoved.title')}
      </h3>
      <ul className="flex flex-col gap-1">
        {stack.removed.map((each) => (
          <li key={each.previous} className="flex flex-col px-2 py-1 text-sm">
            <span className="break-words text-muted-foreground leading-5 line-through">
              {each.title}
            </span>
            <span className="text-faint text-xs">{each.cohort}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

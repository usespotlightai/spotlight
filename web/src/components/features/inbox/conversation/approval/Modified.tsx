import { t } from '@/lib/i18n';

export function Modified() {
  return (
    <span className="text-muted-foreground text-sm italic">
      {t('inbox.modified.modified')}
    </span>
  );
}

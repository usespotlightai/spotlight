import { t } from '@/lib/i18n';
import { toast } from '@/lib/toast';

export const copyLink = async (href: string): Promise<void> => {
  try {
    await navigator.clipboard.writeText(href);
  } catch {
    toast.add({
      type: 'error',
      title: t('common.copyLink.spotlightCouldNotCopyThe'),
    });
    return;
  }

  toast.add({ type: 'success', title: t('common.copyLink.linkCopied') });
};

import { toast } from '@/lib/toast';

export const copyLink = async (href: string): Promise<void> => {
  try {
    await navigator.clipboard.writeText(href);
  } catch {
    toast.add({ type: 'error', title: 'Spotlight could not copy the link' });
    return;
  }

  toast.add({ type: 'success', title: 'Link copied' });
};

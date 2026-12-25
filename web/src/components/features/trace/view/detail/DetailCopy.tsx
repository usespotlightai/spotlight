import { CopyIcon } from '@/components/shared/CopyIcon';
import { useCopied } from '@/hooks/useCopied';
import { t } from '@/lib/i18n';

export function DetailCopy({ text, of }: { text: string; of: string }) {
  const { copied, copy } = useCopied();

  return (
    <button
      type="button"
      onClick={() => void copy(text)}
      aria-label={
        copied
          ? t('trace.detailCopy.copiedOf', { what: of })
          : t('trace.detailCopy.copyOf', { what: of })
      }
      className="relative rounded p-0.5 pointer-coarse:before:absolute pointer-coarse:before:-inset-3 text-faint outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
    >
      <CopyIcon copied={copied} className="size-3" />
    </button>
  );
}

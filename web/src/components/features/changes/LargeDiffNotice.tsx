import { Button } from '@/components/ui/button';
import { LANGUAGE, t } from '@/lib/i18n';

type LargeDiffNoticeProps = {
  lines: number;
  onLoad: () => void;
};

export function LargeDiffNotice({ lines, onLoad }: LargeDiffNoticeProps) {
  return (
    <div className="flex flex-col items-center gap-2 px-3 py-6 text-center">
      <p className="text-muted-foreground text-xs">
        {t('changes.largeDiffNotice.thisLargeDiffIsntShown', {
          lines: lines.toLocaleString(LANGUAGE),
        })}
      </p>
      <Button type="button" onClick={onLoad} variant="outline">
        {t('changes.largeDiffNotice.loadDiff')}
      </Button>
    </div>
  );
}

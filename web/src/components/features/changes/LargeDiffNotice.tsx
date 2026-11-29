import { Button } from '@/components/ui/button';

type LargeDiffNoticeProps = {
  lines: number;
  onLoad: () => void;
};

export function LargeDiffNotice({ lines, onLoad }: LargeDiffNoticeProps) {
  return (
    <div className="flex flex-col items-center gap-2 px-3 py-6 text-center">
      <p className="text-muted-foreground text-xs">
        This large diff isn’t shown. Lines changed: {lines.toLocaleString('en')}
      </p>
      <Button type="button" onClick={onLoad} variant="outline">
        Load diff
      </Button>
    </div>
  );
}

import { ChevronLeft, ChevronRight } from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { t } from '@/lib/i18n';

type InsightsPagerProps = {
  label: string;
  shown: string;
  page: number;
  lastPage: number;
  onPage: (page: number) => void;
};

export function InsightsPager({
  label,
  shown,
  page,
  lastPage,
  onPage,
}: InsightsPagerProps) {
  return (
    <nav
      aria-label={label}
      className="flex items-center justify-end gap-2 text-muted-foreground text-xs"
    >
      <span className="tabular-nums">{shown}</span>
      <Tooltip>
        <TooltipTrigger
          iconOnly
          render={
            <Button
              type="button"
              variant="outline"
              size="icon-sm"
              aria-label={t('insights.insightsPager.previousPage')}
              disabled={page <= 1}
              onClick={() => onPage(page - 1)}
            />
          }
        >
          <ChevronLeft aria-hidden />
        </TooltipTrigger>
        <TooltipContent>
          {t('insights.insightsPager.previousPage')}
        </TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger
          iconOnly
          render={
            <Button
              type="button"
              variant="outline"
              size="icon-sm"
              aria-label={t('insights.insightsPager.nextPage')}
              disabled={page >= lastPage}
              onClick={() => onPage(page + 1)}
            />
          }
        >
          <ChevronRight aria-hidden />
        </TooltipTrigger>
        <TooltipContent>{t('insights.insightsPager.nextPage')}</TooltipContent>
      </Tooltip>
    </nav>
  );
}

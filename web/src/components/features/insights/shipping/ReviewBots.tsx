import { InsightsCard } from '@/components/features/insights/InsightsCard';
import {
  type InsightsColumn,
  InsightsTable,
} from '@/components/features/insights/InsightsTable';
import { t } from '@/lib/i18n';
import { formatCount, formatShare } from '@/lib/insights';
import type { ReviewBot } from '@/lib/insights-shipping';
import { REVIEW_BOTS_NOTE } from '@/lib/insights-shipping';

const COLUMNS: readonly InsightsColumn<ReviewBot>[] = [
  {
    id: 'login',
    header: t('insights.reviewBots.agent'),
    cell: (bot) => bot.login.replace(/\[bot\]$/, ''),
  },
  {
    id: 'comments',
    header: t('insights.reviewBots.comments'),
    cell: (bot) => formatCount(bot.comments),
    numeric: true,
  },
  {
    id: 'reviews',
    header: t('insights.reviewBots.reviews'),
    cell: (bot) => formatCount(bot.reviews),
    numeric: true,
  },
  {
    id: 'resolved',
    header: t('insights.reviewBots.resolved'),
    cell: (bot) => formatShare(bot.resolvedRate),
    numeric: true,
  },
];

export function ReviewBots({ bots }: { bots: readonly ReviewBot[] }) {
  return (
    <InsightsCard
      flat
      tableOnly
      scrolls
      title={t('insights.reviewBots.aiReviewAgents')}
      description={REVIEW_BOTS_NOTE}
    >
      <InsightsTable
        label={t('insights.reviewBots.aiReviewAgents')}
        columns={COLUMNS}
        rows={bots}
        rowKey={(bot) => bot.login}
      />
    </InsightsCard>
  );
}

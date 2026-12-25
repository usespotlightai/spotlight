import { LinkedTaskRow } from '@/components/features/board/task/LinkedTaskRow';
import { TASK_PROPERTIES_HEADING } from '@/components/features/board/task/TaskLayout';
import { t } from '@/lib/i18n';
import type { Task } from '@/lib/task';

type BlocksSectionProps = {
  slug?: string;
  task: Pick<Task, 'blocks'>;
};

export function BlocksSection({ slug, task }: BlocksSectionProps) {
  if (task.blocks.length === 0) {
    return null;
  }

  return (
    <section className="flex flex-col gap-1.5">
      <h2 className={TASK_PROPERTIES_HEADING}>
        {t('board.blocksSection.blocks')}
      </h2>

      {task.blocks.map((waiting) => (
        <LinkedTaskRow key={waiting.id} slug={slug} linked={waiting} />
      ))}
    </section>
  );
}

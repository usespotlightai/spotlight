import { LinkedTaskRow } from '@/components/features/board/task/LinkedTaskRow';
import { TASK_PROPERTIES_HEADING } from '@/components/features/board/task/TaskLayout';
import { t } from '@/lib/i18n';
import type { Task } from '@/lib/task';

type RelatedSectionProps = {
  slug?: string;
  task: Pick<Task, 'related'>;
};

export function RelatedSection({ slug, task }: RelatedSectionProps) {
  if (task.related.length === 0) {
    return null;
  }

  return (
    <section className="flex flex-col gap-1.5">
      <h2 className={TASK_PROPERTIES_HEADING}>
        {t('board.relatedSection.related')}
      </h2>

      {task.related.map((linked) => (
        <LinkedTaskRow key={linked.id} slug={slug} linked={linked} />
      ))}
    </section>
  );
}

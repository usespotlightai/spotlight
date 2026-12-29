import type { NotebookRevisionResponseDto } from '@/lib/api';
import { t } from '@/lib/i18n';
import { since } from '@/lib/since';

export const LONGEST_NOTEBOOK = 8_000;

/** Who wrote a revision and when. A run belongs to the agent. */
export const writtenBy = (
  { by, at }: NotebookRevisionResponseDto,
  agentName: string,
  people: readonly { readonly id: string; readonly name: string }[],
): string =>
  t('agents.notebook.by', {
    person:
      by.kind === 'run'
        ? agentName
        : (people.find((each) => each.id === by.id)?.name ??
          t('members.peopleList.someone')),
    when: since(at),
  });

import type { CommentedStack } from '@change-review/application/ports/comment-bodies.port';
import { checkReasonText } from '@change-review/application/rendering/check-reason.text';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

export const CHANGE_STACK_MARKER = '<!-- spotlight:change-stack -->';

const marked = (stack: CommentedStack, layerId: string): string => {
  if (stack.check?.status === 'waiting') {
    return ' · checking';
  }

  const checked = stack.check?.layers.find((each) => each.step === layerId);

  return checked && !checked.passed ? ' · does not build' : '';
};

export const ChangeStackComment = {
  of(stack: CommentedStack, link: string): string {
    const changes = stack.cohorts.filter((each) => each.kind === 'change');
    const incidental = stack.cohorts.filter((each) => each.kind !== 'change');
    const reason = stack.check ? checkReasonText(stack.check) : null;

    return [
      '### Change stack',
      `Review this pull request layer by layer, in the order it was built: **[open the change stack in Spotlight](${link})**`,
      ...changes.map((cohort) =>
        [
          `**${cohort.title}**`,
          ...cohort.layers.map(
            (layer, place) =>
              `${place + 1}. ${layer.title} (${layer.hunks.length} ${layer.hunks.length === 1 ? 'hunk' : 'hunks'})${marked(stack, layer.id)}`,
          ),
        ].join('\n'),
      ),
      incidental.length > 0
        ? `Incidental: ${incidental.map((each) => each.title).join(', ')}.`
        : null,
      stack.check
        ? `Each layer is checked on its own with \`${stack.check.command}\`.${nonEmpty(reason) ? ` ${reason}` : ''}`
        : null,
    ]
      .filter(Boolean)
      .join('\n\n');
  },

  failed(link: string): string {
    return `### Change stack\n\nSpotlight couldn’t generate the change stack for this pull request. Team members can generate it again: **[open the change stack in Spotlight](${link})**`;
  },

  tooLarge(link: string): string {
    return `### Change stack\n\nThis change is too large for one change stack: **[see the limit in Spotlight](${link})**`;
  },
};

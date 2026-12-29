import { shortened, written } from '@work/application/rendering/approval-asked';
import type { ApprovalDecision } from '@work/domain/value-objects/approval.vo';
import type { ToolCall } from '@work/domain/value-objects/tool-call.vo';

// What an agent reads when a person decided on a call it asked for.
export const ChatApprovalTold = {
  text(input: {
    readonly by: string;
    readonly tool: string;
    readonly decision: ApprovalDecision;
    readonly reason: string;
    readonly changed: ToolCall | null;
  }): string {
    const { by, tool, reason, changed } = input;
    const said = reason ? `They wrote:\n\n${reason}` : null;

    if (input.decision === 'dismissed') {
      return [
        `${by} dismissed your call of \`${tool}\`. Do not make it. Go on without it, or say what you need.`,
        said,
      ]
        .filter(Boolean)
        .join('\n\n');
    }

    return [
      `${by} approved your call of \`${tool}\`. Make the same call again now. It is approved once.`,
      ...(changed
        ? [
            'They changed what it runs with. Call it as before, and it runs with these:',
            ...changed.writtenInputs.map((each) =>
              written(each.name, shortened(each.value)),
            ),
          ]
        : []),
      said,
    ]
      .filter(Boolean)
      .join('\n\n');
  },
};

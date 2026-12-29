import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { WorldMessage } from '@/components/features/inbox/conversation/WorldMessage';

describe('WorldMessage', () => {
  it('shows the integration it came from', () => {
    render(
      <WorldMessage
        at="2026-08-29T12:00:00.000Z"
        body="The checks failed."
        attachments={[]}
        authors={[]}
        source={{ integration: 'github', name: 'GitHub', logo: null }}
        deferredTo={null}
      />,
    );

    expect(screen.getByText('GitHub')).toBeInTheDocument();
  });

  it('names the member who wrote it and the integration', () => {
    render(
      <WorldMessage
        at="2026-08-29T12:00:00.000Z"
        body="Cap it at 500."
        attachments={[]}
        authors={[{ id: 'user_1', name: 'Anna', image: null }]}
        source={{ integration: 'slack', name: 'Slack', logo: null }}
        deferredTo={null}
      />,
    );

    expect(screen.getByText('Anna in Slack')).toBeInTheDocument();
  });

  it('says where the task moves when the run ends, outside the message, while the move waits', () => {
    render(
      <WorldMessage
        at="2026-08-29T12:00:00.000Z"
        body="The checks failed."
        attachments={[]}
        authors={[]}
        source={{ integration: 'github', name: 'GitHub', logo: null }}
        deferredTo="Implementation"
      />,
    );

    expect(
      screen.getByText(
        'Received during a run. If the run doesn’t move the task, it will move to Implementation when the run ends.',
      ),
    ).toBeInTheDocument();
  });
});

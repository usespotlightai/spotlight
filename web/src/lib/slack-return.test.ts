import { beforeEach, describe, expect, it } from 'vitest';

import {
  formatSlackProblem,
  leftForSlack,
  slackReturnPath,
} from '@/lib/slack-return';

describe('the return from Slack', () => {
  beforeEach(() => sessionStorage.clear());

  it('goes back to the page that the person left', () => {
    leftForSlack({ slug: 'acme', teamId: 'team_1' });

    expect(slackReturnPath('connected', 'acme')).toBe(
      '/w/acme/settings/team/team_1/integrations?slack=connected',
    );
    expect(slackReturnPath('failed')).toBe(
      '/w/acme/settings/team/team_1/integrations?slack=failed',
    );
  });

  it('knows no page when nobody left for Slack, or from another workspace', () => {
    expect(slackReturnPath('connected', 'acme')).toBeNull();

    leftForSlack({ slug: 'acme', teamId: 'team_1' });

    expect(slackReturnPath('connected', 'other')).toBeNull();
  });

  it('says why Slack was not connected', () => {
    expect(formatSlackProblem('connected')).toBeNull();
    expect(formatSlackProblem('not-allowed')).toBe(
      'Only a workspace admin can connect Slack.',
    );
    expect(formatSlackProblem('something-new')).toBe(
      'Slack could not be connected. Please try again.',
    );
  });
});

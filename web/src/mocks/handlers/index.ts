import { agentHandlers } from '@/mocks/handlers/agents';
import { artifactHandlers } from '@/mocks/handlers/artifacts';
import { authHandlers } from '@/mocks/handlers/auth';
import { avatarHandlers } from '@/mocks/handlers/avatars';
import { emailsHandlers } from '@/mocks/handlers/emails';
import { inboxHandlers } from '@/mocks/handlers/inbox';
import { insightsHandlers } from '@/mocks/handlers/insights';
import { maintenanceHandlers } from '@/mocks/handlers/maintenance';
import { membersHandlers } from '@/mocks/handlers/members';
import { notificationsHandlers } from '@/mocks/handlers/notifications';
import { settingsHandlers } from '@/mocks/handlers/settings';
import { shellHandlers } from '@/mocks/handlers/shell';
import { slackHandlers } from '@/mocks/handlers/slack';
import { stationHandlers } from '@/mocks/handlers/station';
import { teamHandlers } from '@/mocks/handlers/team';
import { workHandlers } from '@/mocks/handlers/work';

export const handlers = [
  ...authHandlers,
  ...shellHandlers,
  ...inboxHandlers,
  ...workHandlers,
  ...agentHandlers,
  ...artifactHandlers,
  ...stationHandlers,
  ...insightsHandlers,
  ...teamHandlers,
  ...maintenanceHandlers,
  ...settingsHandlers,
  ...slackHandlers,
  ...avatarHandlers,
  ...membersHandlers,
  ...emailsHandlers,
  ...notificationsHandlers,
];

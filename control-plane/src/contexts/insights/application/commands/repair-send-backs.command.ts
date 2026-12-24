import type { SendBacksPage } from '@insights/application/services/repair-send-backs.service';

// For the admin API. The caller authorises the operator of the deployment.
export class RepairSendBacksCommand {
  constructor(
    readonly after: string | null,
    readonly limit: number,
    readonly save: SendBacksPage['save'],
  ) {}
}

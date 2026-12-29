import { useState } from 'react';

import { ChatCheckWork } from '@/components/features/agent/ChatCheckWork';
import { Collapsible } from '@/components/shared/Collapsible';
import { DisclosureToggle } from '@/components/shared/DisclosureToggle';
import type { QuietCheck } from '@/lib/chat';
import { t } from '@/lib/i18n';
import { openedAt } from '@/lib/inbox';

type ChatChecksProps = {
  teamId: string;
  chatId: string;
  checks: readonly QuietCheck[];
};

/** The times in a row that an agent looked at something and had nothing to tell. */
export function ChatChecks({ teamId, chatId, checks }: ChatChecksProps) {
  const [open, setOpen] = useState(false);
  const [first] = checks;

  return (
    <div className="flex flex-col">
      <DisclosureToggle open={open} onToggle={() => setOpen(!open)}>
        {checks.length === 1
          ? t('agent.chatChecks.once', { subject: first.subject })
          : t('agent.chatChecks.many', { count: checks.length })}
      </DisclosureToggle>

      <Collapsible open={open} appear={false} lazy>
        <ol className="flex flex-col gap-3 pt-2 pl-[18px]">
          {checks.map((check) => (
            <li key={check.key} className="flex flex-col gap-1 text-xs">
              <p className="flex items-baseline gap-2 text-muted-foreground">
                <span className="min-w-0 text-foreground [overflow-wrap:anywhere]">
                  {check.subject}
                </span>
                <time dateTime={check.at} className="ml-auto shrink-0">
                  {openedAt(check.at)}
                </time>
              </p>
              {check.said !== '' && (
                <p className="text-muted-foreground [overflow-wrap:anywhere]">
                  {check.said}
                </p>
              )}
              {check.runId !== null && (
                <ChatCheckWork
                  teamId={teamId}
                  chatId={chatId}
                  runId={check.runId}
                />
              )}
            </li>
          ))}
        </ol>
      </Collapsible>
    </div>
  );
}

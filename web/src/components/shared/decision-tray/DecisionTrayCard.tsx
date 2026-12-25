import { Minus } from 'lucide-react';
import { type Ref, useState } from 'react';

import { DecisionPager } from '@/components/shared/decision-tray/DecisionPager';
import { FadingScroll } from '@/components/shared/FadingScroll';
import { IconAction } from '@/components/shared/IconAction';
import { useDecisionSlide } from '@/hooks/useDecisionSlide';
import {
  decisionGroups,
  type DecisionTray,
  DockedContext,
  pillLabel,
} from '@/lib/decision-tray';
import { t } from '@/lib/i18n';

type DecisionTrayCardProps = {
  ref: Ref<HTMLElement>;
  tray: DecisionTray;
  onCollapse: () => void;
};

export function DecisionTrayCard({
  ref,
  tray,
  onCollapse,
}: DecisionTrayCardProps) {
  const { decisions, shown, open } = tray;
  const [slots, setSlots] = useState<Readonly<Record<string, HTMLElement>>>({});
  const stack = useDecisionSlide(shown ? decisions.indexOf(shown) : -1);

  const slotFor = (id: string) => (node: HTMLDivElement | null) => {
    if (node && slots[id] !== node) {
      setSlots((was) => ({ ...was, [id]: node }));
    }
  };

  if (!shown) {
    return null;
  }

  const shownGroup = decisionGroups(decisions).find((group) =>
    group.includes(shown),
  );
  const collapsedAs = shownGroup ? pillLabel(shownGroup) : shown.kind;

  return (
    <section
      ref={ref}
      data-slot="decision-tray"
      aria-label={shown.label}
      hidden={!open}
      className="absolute inset-x-0 bottom-1 z-10 flex max-h-[min(32rem,55vh)] flex-col rounded-2xl border border-border bg-card shadow-xs"
    >
      <header className="flex h-9 shrink-0 items-center justify-between gap-2 pr-1.5 pl-3">
        <span
          data-tray-category
          className="grid min-w-0 font-medium text-muted-foreground text-xs"
        >
          <span className="col-start-1 row-start-1 truncate">{shown.kind}</span>
          {collapsedAs !== shown.kind && (
            <span
              data-collapsed-as
              aria-hidden
              className="col-start-1 row-start-1 truncate opacity-0"
            >
              {collapsedAs}
            </span>
          )}
        </span>
        <IconAction
          label={t('shared.decisionTrayCard.collapse')}
          onClick={onCollapse}
        >
          <Minus />
        </IconAction>
      </header>

      <FadingScroll className="min-h-0" contentClassName="px-3 pb-3">
        <div ref={stack} className="relative">
          {decisions.map((decision) => (
            <div key={decision.id} hidden={decision !== shown}>
              <DockedContext
                value={{
                  controls: slots[decision.id] ?? null,
                  active: open && decision === shown,
                }}
              >
                {decision.content}
              </DockedContext>
            </div>
          ))}
        </div>
      </FadingScroll>

      <footer className="hidden shrink-0 items-center gap-2 px-3 pb-3 has-[[data-shown]>*]:flex">
        {decisions.length > 1 && (
          <span data-shown className="-ml-1.5 flex">
            <DecisionPager
              place={decisions.indexOf(shown)}
              count={decisions.length}
              onStep={tray.step}
            />
          </span>
        )}
        {decisions.map((decision) => (
          <div
            key={decision.id}
            ref={slotFor(decision.id)}
            data-slot="decision-tray-controls"
            data-shown={decision === shown || undefined}
            hidden={decision !== shown}
            className="ml-auto"
          />
        ))}
      </footer>
    </section>
  );
}

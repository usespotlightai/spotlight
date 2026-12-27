import {
  LexicalTypeaheadMenuPlugin,
  MenuOption,
  type MenuResolution,
} from '@lexical/react/LexicalTypeaheadMenuPlugin';
import { COMMAND_PRIORITY_CRITICAL, type TextNode } from 'lexical';
import { useState } from 'react';

import { AgentAvatar } from '@/components/features/agents/AgentAvatar';
import { PersonAvatar } from '@/components/shared/avatar/PersonAvatar';
import { Popover, PopoverContent } from '@/components/ui/popover';
import { t } from '@/lib/i18n';
import { type Mention, mentionsFor, typedMention } from '@/lib/mention';
import { cn } from '@/lib/utils';

class MentionOption extends MenuOption {
  readonly mention: Mention;

  constructor(mention: Mention) {
    super(`${mention.kind}:${mention.id}`);
    this.mention = mention;
  }
}

type MentionMenuProps = {
  mentions: readonly Mention[];
};

/** Offers names after an @. The name goes in as plain text, as if typed. */
export function MentionMenu({ mentions }: MentionMenuProps) {
  const [typed, setTyped] = useState<string | null>(null);
  const [place, setPlace] = useState<MenuResolution | null>(null);
  const options =
    typed === null
      ? []
      : mentionsFor(typed, mentions).map((each) => new MentionOption(each));

  return (
    <LexicalTypeaheadMenuPlugin<MentionOption>
      options={options}
      // Before the Enter that sends the message.
      commandPriority={COMMAND_PRIORITY_CRITICAL}
      triggerFn={(text) => {
        const name = typedMention(text);

        return name === null
          ? null
          : {
              leadOffset: text.length - name.length - 1,
              matchingString: name,
              replaceableString: `@${name}`,
            };
      }}
      onQueryChange={setTyped}
      onOpen={setPlace}
      onClose={() => setPlace(null)}
      onSelectOption={(option, written: TextNode | null, close) => {
        const name = `@${option.mention.name} `;
        written?.setTextContent(name).select(name.length, name.length);
        close();
      }}
      menuRenderFn={(
        _anchor,
        { selectedIndex, selectOptionAndCleanUp, setHighlightedIndex },
      ) =>
        options.length === 0 || !place ? null : (
          <Popover open>
            <PopoverContent
              anchor={{ getBoundingClientRect: place.getRect }}
              side="top"
              sideOffset={12}
              initialFocus={false}
              finalFocus={false}
              id="typeahead-menu"
              role="listbox"
              aria-label={t('shared.mentionMenu.label')}
              className="max-h-64 min-w-44 max-w-72 overflow-y-auto"
            >
              {options.map((option, at) => (
                <div
                  key={option.key}
                  ref={(element) => option.setRefElement(element)}
                  id={`typeahead-item-${at}`}
                  role="option"
                  tabIndex={-1}
                  aria-selected={selectedIndex === at}
                  // Not on click: the caret must stay in the message.
                  onMouseDown={(event) => {
                    event.preventDefault();
                    selectOptionAndCleanUp(option);
                  }}
                  onMouseEnter={() => setHighlightedIndex(at)}
                  className={cn(
                    'flex h-8 cursor-default items-center gap-2 rounded-md px-2 text-sm outline-none pointer-coarse:h-10',
                    selectedIndex === at && 'bg-accent text-accent-foreground',
                  )}
                >
                  <MentionPicture mention={option.mention} />
                  <span className="truncate">{option.mention.name}</span>
                </div>
              ))}
            </PopoverContent>
          </Popover>
        )
      }
    />
  );
}

function MentionPicture({ mention }: { mention: Mention }) {
  return mention.kind === 'agent' ? (
    <AgentAvatar
      look={mention.look}
      mood="idle"
      still
      small
      className="-mx-0.5 size-5"
    />
  ) : (
    <PersonAvatar person={mention} className="data-[size=sm]:size-4" />
  );
}

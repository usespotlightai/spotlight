import type { ReactElement } from 'react';

import { EditorLogo } from '@/components/features/editor/EditorLogo';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { EDITOR_APPS, EDITOR_NAMES, type EditorApp } from '@/lib/editor';
import { t } from '@/lib/i18n';

type EditorMenuItemsProps = {
  onChoose: (app: EditorApp) => void;
};

export function EditorMenuItems({
  onChoose,
}: EditorMenuItemsProps): ReactElement[] {
  return EDITOR_APPS.map((app) => (
    <DropdownMenuItem key={app} closeOnClick onClick={() => onChoose(app)}>
      <EditorLogo app={app} />
      {t('editor.editorMenuItems.openInEditorNames', {
        editorNames: EDITOR_NAMES[app],
      })}
    </DropdownMenuItem>
  ));
}

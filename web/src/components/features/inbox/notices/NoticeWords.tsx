import { useRef } from 'react';

import { MarkdownEditor } from '@/components/shared/form/MarkdownEditor';
import { useInAppLinks } from '@/hooks/useInAppLinks';

type NoticeWordsProps = {
  words: readonly string[];
  label: string;
};

export function NoticeWords({ words, label }: NoticeWordsProps) {
  const written = useRef<HTMLDivElement>(null);
  useInAppLinks(written);

  if (words.length === 0) {
    return null;
  }

  return (
    <div ref={written}>
      <MarkdownEditor
        readOnly
        keepLineBreaks
        initialValue={words.join('\n\n')}
        placeholder={''}
        ariaLabel={label}
        className="border-none bg-transparent p-0"
      />
    </div>
  );
}

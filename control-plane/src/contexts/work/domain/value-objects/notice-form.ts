import { InvalidNoticeError } from '@work/domain/exceptions/invalid-notice.error';

export const NOTICE_FORMS = ['ended', 'advice', 'pattern'] as const;

export type NoticeForm = (typeof NOTICE_FORMS)[number];

export const noticeForm = (raw: string): NoticeForm => {
  const form = NOTICE_FORMS.find((each) => each === raw);

  if (!form) {
    throw new InvalidNoticeError(
      `form must be one of ${NOTICE_FORMS.join(', ')}, not ${raw}`,
    );
  }

  return form;
};

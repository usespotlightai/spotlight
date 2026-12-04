import { CHANGE_VERDICT_DAYS } from '@shared-kernel/domain/change-verdict-window';

// The before/after verdict counts every run at the station, so a fix for a narrow pattern takes long to confirm (DOP-28).
export const NARROW_WAIT = `Narrow patterns can take up to ${CHANGE_VERDICT_DAYS} days to confirm, because the check counts every run at the station; the gate already proved it on the affected tasks before the merge.`;

export const CONFIRMED_AFTER_MERGE = `After the merge, Spotlight watches live runs to confirm the fix. ${NARROW_WAIT}`;

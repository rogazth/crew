import { create } from "zustand";
import { NOTICE_DEFAULTS, type KindPrefs, type NoticeKind, type NoticePrefs } from "../lib/noticePrefs";

/** Acted out: what the person chooses of notices. This window has it until it is loaded again. What really rules them (state/notices.ts) hears nothing of it. */
export const useNoticeChoices = create<NoticePrefs>()(() => NOTICE_DEFAULTS);
export const chooseNotices = (change: Partial<NoticePrefs>) => useNoticeChoices.setState(change);
export const chooseKind = (kind: NoticeKind, change: Partial<KindPrefs>) => useNoticeChoices.setState(({ kinds }) => ({ kinds: { ...kinds, [kind]: { ...kinds[kind], ...change } } }));

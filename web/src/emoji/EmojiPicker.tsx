// SPDX-License-Identifier: AGPL-3.0-or-later
import { EmojiPicker as Frimousse, type EmojiPickerListCategoryHeaderProps, type EmojiPickerListEmojiProps, type EmojiPickerListRowProps } from "frimousse";
import { useLayoutEffect, useState, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { inputClass } from "../components/form";
import { mediaQueryHook } from "../hooks/mediaQuery";
import { useDialog } from "../hooks/useDialog";
import { emojiData } from "./emojiData";
import { keepSkinTone, recentEmojis, rememberEmoji, skinTone } from "./recent";

const useWide = mediaQueryHook("(min-width: 40rem)");

/** Between what opened it and the panel, and between the panel and the window's edge. */
const GAP = 4;
const MARGIN = 8;

/** Where it opens: the caret, or what opened it. */
export type Anchor = { left: number; top: number; bottom: number };

const emojiClass = "flex size-9 flex-none items-center justify-center rounded-[8px] text-[1.375rem] leading-none";

const CategoryHeader = ({ category, ...props }: EmojiPickerListCategoryHeaderProps) => (
  <div {...props} className="bg-surface px-1 pt-2 pb-1 text-xs font-medium text-muted">
    {category.label}
  </div>
);
const Row = ({ children, ...props }: EmojiPickerListRowProps) => (
  <div {...props} className="gap-0.5">
    {children}
  </div>
);
const Emoji = ({ emoji, ...props }: EmojiPickerListEmojiProps) => (
  <button {...props} className={`${emojiClass} data-[active]:bg-surface-2`}>
    {emoji.emoji}
  </button>
);

/**
 * The emoji picker (vault icons design §2, §4): a search over the emojis' names and tags in the interface's language,
 * the emojis chosen lately on this device, skin tones, and the grid by category. A panel beside what opened it (the
 * caret in Write mode) on a computer, a sheet below `sm`. The search has the focus, arrows move through the grid, Enter
 * chooses, Escape and a tap beside it close it and give the focus back. `onRemove`, where given, is Remove icon.
 */
export default function EmojiPicker({ title, anchor, onPick, onRemove, onClose }: { title: string; anchor?: Anchor; onPick(emoji: string): void; onRemove?(): void; onClose(): void }) {
  const { t, i18n } = useTranslation();
  const dialog = useDialog<HTMLDivElement>(onClose);
  const wide = useWide();
  const [recent] = useState(recentEmojis);
  const [search, setSearch] = useState("");
  // What opened it, where no place is given: the focused control, measured before the search takes the focus.
  const [at] = useState<Anchor | undefined>(() => {
    if (anchor) return anchor;
    const opener = document.activeElement;
    if (!(opener instanceof HTMLElement) || opener === document.body) return undefined;
    const box = opener.getBoundingClientRect();
    return box.width === 0 && box.height === 0 ? undefined : { left: box.left, top: box.top, bottom: box.bottom };
  });
  // Unseen while it is measured, but not `visibility: hidden`: the search can't take the focus then, and the dialog
  // gives it on open, before the place is set.
  const [place, setPlace] = useState<CSSProperties>({ opacity: 0 });

  useLayoutEffect(() => {
    if (!wide || !at) return setPlace({});
    const box = dialog.current!.getBoundingClientRect();
    const left = Math.max(MARGIN, Math.min(at.left, window.innerWidth - box.width - MARGIN));
    const below = at.bottom + GAP;
    setPlace(below + box.height <= window.innerHeight - MARGIN || at.top - GAP - box.height < MARGIN ? { top: Math.min(below, window.innerHeight - box.height - MARGIN), left } : { bottom: window.innerHeight - at.top + GAP, left });
  }, [wide, at]);

  const pick = (emoji: string) => {
    rememberEmoji(emoji);
    onPick(emoji);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-[55]">
      <div aria-hidden className={`absolute inset-0 ${wide ? "" : "bg-black/35"}`} onClick={onClose} />
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        data-sheet={wide ? undefined : ""}
        style={wide && at ? place : undefined}
        className={`absolute flex flex-col border border-line bg-surface shadow-lg ${
          wide
            ? `w-[20.5rem] rounded-[12px] p-2 ${at ? "" : "top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2"}`
            : "inset-x-0 bottom-0 rounded-t-[16px] border-b-0 px-3 pt-3 pb-[max(12px,env(safe-area-inset-bottom))]"
        }`}
      >
        <Frimousse.Root
          locale={i18n.language}
          columns={wide ? 8 : 9}
          skinTone={skinTone()}
          resolveEmojiData={emojiData}
          onEmojiSelect={({ emoji }) => pick(emoji)}
          className="flex min-h-0 flex-col gap-2"
        >
          <div className="flex items-center gap-1">
            <Frimousse.Search
              data-autofocus
              aria-label={t("emoji.search")}
              placeholder={t("emoji.search")}
              onChange={(e) => setSearch(e.target.value)}
              className={`${inputClass} h-10 min-w-0 flex-1`}
            />
            <Frimousse.SkinTone emoji="✋">
              {({ skinTone: tone, setSkinTone, skinToneVariations }) => {
                const at = skinToneVariations.findIndex((v) => v.skinTone === tone);
                const next = skinToneVariations[(at + 1) % skinToneVariations.length].skinTone;
                return (
                  <button
                    type="button"
                    aria-label={t("emoji.skinTone")}
                    title={t("emoji.skinTone")}
                    onClick={() => {
                      setSkinTone(next);
                      keepSkinTone(next);
                    }}
                    className={`${emojiClass} size-10 hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent`}
                  >
                    {skinToneVariations[Math.max(0, at)].emoji}
                  </button>
                );
              }}
            </Frimousse.SkinTone>
          </div>
          {recent.length > 0 && !search && (
            <div role="group" aria-label={t("emoji.recent")} className="flex flex-col gap-1">
              <span aria-hidden className="px-1 text-xs font-medium text-muted">
                {t("emoji.recent")}
              </span>
              <div className="flex flex-wrap gap-0.5">
                {recent.map((emoji) => (
                  <button key={emoji} type="button" aria-label={emoji} onClick={() => pick(emoji)} className={`${emojiClass} hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent`}>
                    {emoji}
                  </button>
                ))}
              </div>
            </div>
          )}
          <Frimousse.Viewport className={`relative outline-none ${wide ? "h-[16rem]" : "h-[40dvh]"}`}>
            <Frimousse.Loading className="absolute inset-0 flex items-center justify-center text-sm text-muted">{t("emoji.loading")}</Frimousse.Loading>
            <Frimousse.Empty className="absolute inset-0 flex items-center justify-center text-sm text-muted">{t("emoji.empty")}</Frimousse.Empty>
            <Frimousse.List components={{ CategoryHeader, Row, Emoji }} />
          </Frimousse.Viewport>
        </Frimousse.Root>
        {onRemove && (
          <button
            type="button"
            onClick={() => {
              onRemove();
              onClose();
            }}
            className="mt-2 min-h-10 rounded-[10px] px-3 text-left text-sm text-text-body hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent"
          >
            {t("emoji.remove")}
          </button>
        )}
      </div>
    </div>
  );
}

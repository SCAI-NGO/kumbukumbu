// SPDX-License-Identifier: AGPL-3.0-or-later
import { MessageCircle } from "lucide-react";
import { useEffect, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { commentTarget } from "./commentSelection";

type Target = { excerpt: string; end: number };

/** Where a range ends on screen; jsdom's ranges have no box, so its end's element stands in. */
function boxOf(range: Range): DOMRect {
  if (typeof range.getBoundingClientRect === "function") return range.getBoundingClientRect();
  const end = range.endContainer;
  return (end.nodeType === Node.ELEMENT_NODE ? (end as Element) : end.parentElement!).getBoundingClientRect();
}

/**
 * The floating Comment… button beside a selection of the note's own text in Read mode (teamwork design §1.2): it
 * follows the selection, and a tap hands what was selected to `onComment`. Shown only while `article` is the note's
 * text and the note may be written (the caller mounts it then).
 */
export default function CommentButton({ article, onComment }: { article: RefObject<HTMLElement | null>; onComment(target: Target): void }) {
  const { t } = useTranslation();
  const [at, setAt] = useState<{ target: Target; left: number; top: number } | null>(null);

  useEffect(() => {
    const update = () => {
      const selection = document.getSelection();
      const range = selection && selection.rangeCount > 0 ? selection.getRangeAt(0) : null;
      const target = range && article.current ? commentTarget(range, article.current) : null;
      if (!range || !target) return setAt(null);
      const box = boxOf(range);
      // Below the selection's end, where the phone's own selection menu (above it) doesn't cover it; on screen.
      setAt({ target, left: Math.max(8, Math.min(box.right - 60, window.innerWidth - 140)), top: Math.min(box.bottom + 8, window.innerHeight - 52) });
    };
    document.addEventListener("selectionchange", update);
    window.addEventListener("scroll", update, true);
    window.addEventListener("resize", update);
    return () => {
      document.removeEventListener("selectionchange", update);
      window.removeEventListener("scroll", update, true);
      window.removeEventListener("resize", update);
    };
  }, [article]);

  if (!at) return null;
  return createPortal(
    <button
      type="button"
      // The selection stays as it is until the dialog opens.
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => {
        onComment(at.target);
        setAt(null);
      }}
      style={{ left: at.left, top: at.top }}
      className="fixed z-30 flex min-h-11 items-center gap-1.5 rounded-full border border-line bg-raised px-3.5 text-[0.875rem] font-medium text-text shadow-lg focus-visible:outline-2 focus-visible:outline-accent print:hidden"
    >
      <MessageCircle size={16} aria-hidden className="text-muted" />
      {t("note.comment.action")}
    </button>,
    document.body,
  );
}

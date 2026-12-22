// SPDX-License-Identifier: AGPL-3.0-or-later
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { folderOf, noteUrl, titleOf } from "../api/paths";
import { secondaryButtonClass } from "../components/form";
import NoteMark from "../external/NoteMark";
import { useDialog } from "../hooks/useDialog";
import { useInWindow } from "../windows/context";

/** The notes a link could mean, each with its folder to tell them apart; following one closes the dialog. */
export default function AmbiguousLinkDialog({
  target,
  candidates,
  onClose,
  hrefOf = noteUrl,
  stateOf,
}: {
  target: string;
  candidates: string[];
  onClose(): void;
  /** Where a candidate is opened; a checkpoint's links stay inside it. */
  hrefOf?: (path: string) => string;
  /** The router state a candidate is opened with (a link's block, `NoteAt`). */
  stateOf?: (path: string) => unknown;
}) {
  const { t } = useTranslation();
  const dialog = useDialog<HTMLDivElement>(onClose);
  // From a window, the note takes the window's place in the history.
  const inWindow = useInWindow();
  // Not inside the note's text: a dialog there would sit in a paragraph.
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-bg/80 p-4 sm:items-center">
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="ambiguous-link-title"
        className="flex max-h-full w-full max-w-sm flex-col gap-3 rounded-[14px] border border-line bg-surface-2 p-5"
      >
        <h2 id="ambiguous-link-title" className="text-lg font-bold break-words text-text">
          {t("note.ambiguousLink.title", { target })}
        </h2>
        <ul className="-mx-2 min-h-0 overflow-y-auto">
          {candidates.map((path) => (
            <li key={path}>
              <Link
                to={hrefOf(path)}
                replace={inWindow}
                state={stateOf?.(path)}
                onClick={onClose}
                className="flex min-h-11 min-w-0 flex-col justify-center rounded-[8px] px-2 py-1 focus-visible:outline-2 focus-visible:outline-accent"
              >
                <span className="flex items-center gap-1.5">
                  <span className="truncate text-accent-text">{titleOf(path)}</span>
                  <NoteMark path={path} />
                </span>
                <span className="font-mono text-[0.75rem] [overflow-wrap:anywhere] text-muted">{folderOf(path).slice(1).split("/").join(" / ")}</span>
              </Link>
            </li>
          ))}
        </ul>
        <button type="button" onClick={onClose} className={secondaryButtonClass}>
          {t("common.cancel")}
        </button>
      </div>
    </div>,
    document.body,
  );
}

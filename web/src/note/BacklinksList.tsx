// SPDX-License-Identifier: AGPL-3.0-or-later
import { Link2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useBacklinks } from "../api/notes";
import { crumbOf, titleOf } from "../api/paths";
import SourceMark from "../external/SourceMark";
import { useOpenNote } from "../shell/openInPane";
import SimilarNotes from "./SimilarNotes";
import UnlinkedMentions from "./UnlinkedMentions";

/**
 * "Linked from": each note with a line linking here, once, in the server's order. At the note's bottom it is set off
 * from the text by a gap and a rule; in the side panel (`panel`) it starts at the top.
 */
export default function BacklinksList({ path, panel = false }: { path: string; panel?: boolean }) {
  const { t } = useTranslation();
  const backlinks = useBacklinks(path);
  const openNote = useOpenNote();
  const sources = [...new Map((backlinks.data ?? []).map((b) => [b.path, b])).values()];
  // Below the mentions, as what links here by meaning rather than by name.
  const mentions = (
    <>
      <UnlinkedMentions path={path} linked={sources.length > 0} panel={panel} />
      <SimilarNotes path={path} />
    </>
  );
  if (sources.length === 0) return mentions;

  return (
    <>
      <section aria-label={t("note.backlinks.label")} className={panel ? undefined : "mt-[1.875rem] border-t border-line pt-4"}>
        <h2 className="mb-1.5 font-mono text-[0.6875rem] font-medium tracking-[0.08em] text-dim uppercase">
          {t("note.backlinks.heading", { count: sources.length })}
        </h2>
        <ul>
          {sources.map((b) => (
            <li key={b.path}>
              <button
                type="button"
                data-opens-note
                onClick={() => openNote(b.path)}
                className="flex min-h-12 w-full items-center gap-2.5 border-b border-line px-1 text-left text-text focus-visible:outline-2 focus-visible:outline-accent"
              >
                <Link2 size={18} strokeWidth={1.8} aria-hidden className="flex-none text-accent-text" />
                <span className="min-w-0 flex-1 truncate">{titleOf(b.path)}</span>
                {b.external && <SourceMark type={b.external} />}
                {b.ambiguous && <span className="flex-none font-mono text-[0.6875rem] text-dim">{t("note.backlinks.ambiguous")}</span>}
                <span className="max-w-[40%] flex-none truncate font-mono text-[0.6875rem] text-dim">{crumbOf(b.path)}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
      {mentions}
    </>
  );
}

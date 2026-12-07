// SPDX-License-Identifier: AGPL-3.0-or-later
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "../api/error-text";
import { useVaults } from "../api/notes";
import { vaultOf } from "../api/paths";
import { useTags } from "../api/tags";
import { inputClass, labelClass, primaryButtonClass } from "../components/form";
import { Sheet } from "../components/Sheet";
import { showToast } from "../components/Toast";
import { useEditor } from "../state/editor";
import { normaliseTag } from "../tags/tags";
import { ChangedSincePreview } from "./useReplace";
import { useApplyRename, useRenamePreview, type TagRenamePreview } from "./useRenameTag";

/**
 * Rename tag… (teamwork design §3): a new name for `tag`, and every line it changes in the vault open, by note, before
 * Rename. Renaming into a tag that exists merges the two. `onRenamed` gets the new name once it is written.
 */
export default function RenameTag({ tag, onClose, onRenamed }: { tag: string; onClose(): void; onRenamed(to: string): void }) {
  const { t } = useTranslation();
  const id = useId();
  const current = useEditor((s) => s.currentPath);
  const activeVault = useEditor((s) => s.activeVault);
  const vaults = useVaults({ passive: true }).data;
  const tags = useTags().data;
  const vault = current ? vaultOf(current) : (activeVault ?? vaults?.[0]?.name ?? null);
  const [name, setName] = useState(tag);
  const [problem, setProblem] = useState<string | null>(null);

  const to = normaliseTag(name);
  const untouched = name === tag;
  const same = to === tag;
  const merges = to !== null && !same && tags?.some((l) => l.tag.toLowerCase() === to.toLowerCase() && l.tag.toLowerCase() !== tag.toLowerCase());
  const request = vault && to && !same ? { path: `/${vault}`, from: tag, to } : null;
  const preview = useRenamePreview(request);
  const data = preview.data;
  const apply = useApplyRename();

  const run = () => {
    if (!request || !data?.plan) return;
    setProblem(null);
    apply.mutate(
      { ...request, plan: data.plan },
      {
        onSuccess: (r) => {
          showToast(t("tags.rename.renamed", { count: r.versions.length, renamed: t("tags.rename.tags", { count: Number(r.renamed) }) }));
          onRenamed(request.to);
        },
        onError: (err) =>
          setProblem(
            err instanceof ChangedSincePreview
              ? t("tags.rename.changedSince", { notes: err.changed.join(", ") })
              : // The engine's words for an agent ("unknown or expired plan 1a2b…; preview again"), said for the dialog.
                /^(unknown or expired )?plan /.test(errorText(err))
                ? t("tags.rename.expired")
                : t("tags.rename.failed", { error: errorText(err) }),
          ),
      },
    );
  };

  return (
    <Sheet title={t("tags.rename.title", { tag })} onClose={onClose}>
      <div className="flex min-h-0 flex-col gap-3 overflow-y-auto px-[1.125rem]">
        <p className="text-sm text-text-body">{t("tags.rename.inVault", { vault: vault ?? "", tag })}</p>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-name`} className={labelClass}>
            {t("tags.rename.newName")}
          </label>
          <input
            id={`${id}-name`}
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setProblem(null);
            }}
            aria-invalid={to === null ? true : undefined}
            aria-describedby={`${id}-hint`}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            className={`${inputClass} font-mono`}
          />
          <p id={`${id}-hint`} className="text-sm text-text-body">
            {to === null ? t("tags.rename.invalid") : same && !untouched ? t("tags.rename.same") : merges ? t("tags.rename.merges", { tag: to }) : ""}
          </p>
        </div>
        {problem && (
          <p role="alert" className="rounded-[10px] border border-warning px-3 py-2 text-sm text-text">
            {problem}
          </p>
        )}
        {preview.error != null && (
          <p role="alert" className="text-sm text-text-body">
            {errorText(preview.error)}
          </p>
        )}
        <p role="status" className="text-sm text-muted">
          {request && preview.waiting && !data
            ? t("tags.rename.looking")
            : data && (data.notes.length ? t("tags.rename.found", { count: data.notes.length, tags: t("tags.rename.tags", { count: Number(data.total) }) }) : t("tags.rename.none", { vault: vault ?? "", tag }))}
        </p>
        {data && <Lines data={data} />}
        <button type="button" disabled={!data?.plan || preview.waiting || apply.isPending} onClick={run} className={primaryButtonClass}>
          {t("tags.rename.submit")}
        </button>
      </div>
    </Sheet>
  );
}

/** Each changed line by note, as it is and as it becomes; and the notes left as they are, with why. */
function Lines({ data }: { data: TagRenamePreview }) {
  const { t } = useTranslation();
  return (
    <>
      {data.leftOut.length > 0 && (
        <div className="flex flex-col gap-1 rounded-[10px] border border-line bg-surface-2 px-3 py-2 text-sm text-text">
          <p>{t("tags.rename.leftOut")}</p>
          <ul>
            {data.leftOut.map((l) => (
              <li key={l.path}>
                <span className="font-mono text-[0.8125rem] break-all">{l.path}</span>: {t(`tags.rename.reason.${l.reason === "structural" ? "structural" : "frontmatter"}`)}
              </li>
            ))}
          </ul>
        </div>
      )}
      <ul aria-label={t("tags.rename.notes")} className="flex flex-col gap-3">
        {data.notes.map((note) => (
          <li key={note.path} className="rounded-[12px] border border-line bg-surface px-3 py-2">
            <p className="py-1 font-mono text-[0.8125rem] break-all text-text">{note.path}</p>
            <ul aria-label={note.path} className="flex flex-col gap-1">
              {note.lines.map((l) => (
                // The <del> and <ins> are said in words: a reader would run them together.
                <li
                  key={l.line}
                  aria-label={
                    l.after == null
                      ? t("tags.rename.lineGoes", { line: l.line, before: l.before })
                      : t("tags.rename.lineBecomes", { line: l.line, before: l.before, after: l.after })
                  }
                  className="flex items-baseline gap-2.5 px-1 text-[0.875rem] text-text-body"
                >
                  <span aria-hidden className="w-8 flex-none text-right font-mono text-[0.75rem] text-dim">
                    {l.line}
                  </span>
                  <span aria-hidden className="flex min-w-0 flex-col font-mono text-[0.8125rem] break-words whitespace-pre-wrap">
                    <del className="bg-warning/15 text-text">{l.before}</del>
                    {l.after != null && <ins className="bg-accent/15 text-text no-underline">{l.after}</ins>}
                  </span>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </>
  );
}

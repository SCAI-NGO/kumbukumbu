// SPDX-License-Identifier: AGPL-3.0-or-later
import { useId, useMemo, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { fileKindOfEntry, findFolder, useTree, type TreeFolder, type TreeNote } from "../api/notes";
import { FormError, inputClass, labelClass, primaryButtonClass, secondaryButtonClass } from "../components/form";
import { withoutSourceFolders } from "../vaults/sourceFolders";
import { INBOX_NOTE } from "./inbox";
import { newNoteName, recentTargets, type Target } from "./targets";

const allFolders = (f: TreeFolder): TreeFolder[] => [f, ...f.folders.flatMap(allFolders)];

/** A note a share may go into: a note, not a file, without a read-only mark. */
const open = (n: TreeNote) => fileKindOfEntry(n) === "note" && !n.readOnlyMine && !n.readOnlyOwner;

/** `vault`'s tree once it is known; while it loads, or still the last vault's, none. */
export function useVaultTree(vault: string | null): TreeFolder | null {
  const tree = useTree(vault);
  const root = tree.data && tree.data.root.path === `/${vault}` ? tree.data.root : null;
  // An article's pictures lie in its source's folder: no place for a note.
  return useMemo(() => root && withoutSourceFolders(root), [root]);
}

/** `vault`'s recent targets that are still notes there she may write, the most recent first. */
export function offeredTargets(vault: string, root: TreeFolder): string[] {
  const notes = new Set(allFolders(root).flatMap((f) => f.notes.filter(open).map((n) => n.path)));
  return recentTargets(vault).filter((p) => notes.has(`/${vault}/${p}`));
}

/** `Projects/Pump.md` → `Projects / Pump`. */
const labelOf = (path: string) => path.replace(/\.md$/i, "").split("/").join(" / ");

/** What the Save button names: the note's title, or the Inbox. */
export const targetName = (target: Target, inbox: string) => (target.kind === "inbox" ? inbox : target.path.slice(target.path.lastIndexOf("/") + 1).replace(/\.md$/i, ""));

type Mode = { kind: "rows" } | { kind: "browse"; folder: string } | { kind: "new" };

/**
 * The note of `vault` a share goes to (ADR 0169): the Inbox, the recent targets still there, and a note picked or
 * named here, as rows; "Choose another note…" browses the vault's folders in place, "New note…" names one to be made.
 * Nothing is written here: a new note is made when she saves.
 */
export default function TargetPicker({ vault, value, onChange }: { vault: string; value: Target; onChange(t: Target): void }) {
  const { t } = useTranslation();
  const id = useId();
  const root = useVaultTree(vault);
  const [mode, setMode] = useState<Mode>({ kind: "rows" });
  const [name, setName] = useState("");
  const [parent, setParent] = useState(`/${vault}`);
  const [problem, setProblem] = useState<string | null>(null);

  const pick = (target: Target) => {
    onChange(target);
    setMode({ kind: "rows" });
  };

  if (mode.kind === "browse" && root) {
    const here = findFolder(root, mode.folder) ?? root;
    const crumbs = here.path.slice(1).split("/");
    const notes = here.notes.filter(open);
    return (
      <div className="flex flex-col gap-2">
        <span className={labelClass}>{t("capture.note")}</span>
        <nav className="flex flex-wrap items-center gap-1 text-sm text-muted">
          {crumbs.map((c, i) => (
            <span key={i} className="flex items-center gap-1">
              {i > 0 && <span aria-hidden="true">/</span>}
              <button type="button" onClick={() => setMode({ kind: "browse", folder: `/${crumbs.slice(0, i + 1).join("/")}` })} className="min-h-11 px-1 text-accent-text">
                {c}
              </button>
            </span>
          ))}
        </nav>
        <ul className="flex flex-col">
          {here.folders.map((f) => (
            <li key={f.path}>
              <button type="button" onClick={() => setMode({ kind: "browse", folder: f.path })} className="flex min-h-11 w-full items-center justify-between gap-2 text-left text-text">
                <span className="min-w-0 truncate">{f.name}</span>
                <span aria-hidden="true" className="text-muted">
                  ›
                </span>
              </button>
            </li>
          ))}
          {notes.map((n) => (
            <li key={n.path}>
              <button
                type="button"
                onClick={() => {
                  const path = n.path.slice(vault.length + 2);
                  pick(path === INBOX_NOTE ? { kind: "inbox" } : { kind: "note", path });
                }}
                className="flex min-h-11 w-full items-center text-left text-text-body"
              >
                <span className="min-w-0 truncate">{n.name.replace(/\.md$/i, "")}</span>
              </button>
            </li>
          ))}
        </ul>
        {!here.folders.length && !notes.length && <p className="text-sm text-muted">{t("capture.empty")}</p>}
        <button type="button" onClick={() => setMode({ kind: "rows" })} className={secondaryButtonClass}>
          {t("capture.back")}
        </button>
      </div>
    );
  }

  if (mode.kind === "new" && root) {
    const submit = (e: FormEvent) => {
      e.preventDefault();
      const fileName = newNoteName(name);
      if (fileName === null) return setProblem(t("capture.badName"));
      const path = `${parent}/${fileName}`;
      // Taken ignoring case, as the vault compares names; nothing is ever appended to a note by that name unasked.
      if (findFolder(root, parent)?.notes.some((n) => n.path.toLowerCase() === path.toLowerCase())) return setProblem(t("capture.exists", { name: fileName }));
      pick({ kind: "new", path: path.slice(vault.length + 2) });
    };
    return (
      <form onSubmit={submit} className="flex flex-col gap-3">
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-name`} className={labelClass}>
            {t("capture.name")}
          </label>
          <input id={`${id}-name`} value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" className={inputClass} />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-folder`} className={labelClass}>
            {t("capture.folder")}
          </label>
          <select id={`${id}-folder`} value={parent} onChange={(e) => setParent(e.target.value)} className={inputClass}>
            {allFolders(root).map((f) => (
              <option key={f.path} value={f.path}>
                {f === root ? t("capture.topLevel", { vault }) : f.path.slice(1).split("/").join(" / ")}
              </option>
            ))}
          </select>
        </div>
        {problem && <FormError>{problem}</FormError>}
        <div className="flex gap-2">
          <button type="button" onClick={() => setMode({ kind: "rows" })} className={secondaryButtonClass}>
            {t("capture.back")}
          </button>
          <button type="submit" className={primaryButtonClass}>
            {t("capture.useName")}
          </button>
        </div>
      </form>
    );
  }

  const offered = root ? offeredTargets(vault, root) : [];
  // A note picked or named here shows as a row of its own until it is saved to, and so becomes a recent one.
  const rows: Target[] = [{ kind: "inbox" }, ...offered.map((path) => ({ kind: "note" as const, path }))];
  if (value.kind !== "inbox" && !offered.includes(value.path)) rows.push(value);
  const same = (a: Target, b: Target) => a.kind === b.kind && (a.kind === "inbox" || (b.kind !== "inbox" && a.path === b.path));
  return (
    <fieldset className="flex flex-col">
      <legend className={`${labelClass} mb-1`}>{t("capture.note")}</legend>
      {rows.map((row) => (
        <label key={row.kind === "inbox" ? "" : row.path} className="flex min-h-11 items-center gap-3 text-text">
          <input type="radio" name={`${id}-target`} checked={same(row, value)} onChange={() => onChange(row)} />
          <span className="min-w-0 truncate">{row.kind === "inbox" ? t("capture.inbox") : labelOf(row.path)}</span>
        </label>
      ))}
      {root && (
        <div className="mt-1 flex flex-wrap gap-2">
          <button type="button" onClick={() => setMode({ kind: "browse", folder: `/${vault}` })} className={secondaryButtonClass}>
            {t("capture.choose")}
          </button>
          <button
            type="button"
            onClick={() => {
              setName("");
              setParent(`/${vault}`);
              setProblem(null);
              setMode({ kind: "new" });
            }}
            className={secondaryButtonClass}
          >
            {t("capture.newNote")}
          </button>
        </div>
      )}
    </fieldset>
  );
}

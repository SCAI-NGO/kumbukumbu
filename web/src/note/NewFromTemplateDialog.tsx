// SPDX-License-Identifier: AGPL-3.0-or-later
import { useId, useMemo, useState, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { useTree } from "../api/notes";
import { vaultOf } from "../api/paths";
import { secondaryButtonClass } from "../components/form";
import { useDialog } from "../hooks/useDialog";
import { findTemplates, templatePaths } from "./templates";

/**
 * New note from template… (ADR 0122): the vault's templates, filtered as typed, as Insert template lists them; the one
 * chosen (`onPick`) starts a new note in `folder`. Without templates, the way to the first one (`onNewTemplate`).
 */
export default function NewFromTemplateDialog({ folder, onPick, onNewTemplate, onClose }: { folder: string; onPick(template: string): void; onNewTemplate(): void; onClose(): void }) {
  const { t } = useTranslation();
  const vault = vaultOf(folder);
  const tree = useTree(vault);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const listId = useId();
  const titleId = useId();
  const dialog = useDialog<HTMLDivElement>(onClose);
  const all = useMemo(() => (tree.data ? templatePaths(tree.data.root, vault, "") : []), [tree.data, vault]);
  const shown = useMemo(() => findTemplates(all, vault, query), [all, vault, query]);
  const at = Math.min(active, shown.length - 1);

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    // While an IME composes, Enter and the arrows are the IME's.
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && shown.length) setActive((i) => (i + (e.key === "ArrowDown" ? 1 : shown.length - 1)) % shown.length);
    else if (e.key === "Enter" && shown[at]) onPick(shown[at].path);
    else return;
    e.preventDefault();
  };

  return (
    <div className="absolute inset-0 z-40 flex items-end justify-center bg-black/55 sm:items-center">
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="k-sheet flex max-h-[80vh] w-full max-w-md flex-col gap-3 rounded-t-[16px] border border-line bg-surface p-4 pb-[max(20px,env(safe-area-inset-bottom))] sm:rounded-[16px]"
      >
        <div>
          <h2 id={titleId} className="text-[1.375rem] font-bold text-text">
            {t("note.newFromTemplate.title")}
          </h2>
          <p className="text-sm text-muted">{t("note.newFromTemplate.in", { folder: folder.slice(1).split("/").join(" / ") })}</p>
        </div>
        <input
          role="combobox"
          data-autofocus
          aria-label={t("note.templates.find")}
          aria-expanded={shown.length > 0}
          aria-controls={listId}
          aria-activedescendant={at >= 0 ? `${listId}-${at}` : undefined}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
          placeholder={t("note.templates.title")}
          className="h-11 flex-none rounded-[10px] border border-line bg-surface-2 px-3 text-[max(1rem,16px)] text-text outline-none placeholder:text-muted focus-visible:border-accent"
        />
        <ul id={listId} role="listbox" aria-label={t("note.templates.title")} className="min-h-0 overflow-y-auto">
          {shown.map((template, i) => (
            <li
              key={template.path}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === at}
              onMouseMove={() => i !== at && setActive(i)}
              onClick={() => onPick(template.path)}
              className={`flex min-h-11 cursor-pointer flex-col justify-center rounded-[8px] px-3 py-1 ${i === at ? "bg-accent/15" : ""}`}
            >
              <span className="truncate text-[0.9375rem] text-text">{template.name}</span>
              {template.folder && <span className="truncate font-mono text-[0.6875rem] text-dim">{template.folder}</span>}
            </li>
          ))}
        </ul>
        {tree.isPending ? (
          <p className="text-[0.9375rem] text-muted">{t("common.loading")}</p>
        ) : tree.isError ? (
          <p className="text-[0.9375rem] text-muted">{t("note.templates.loadFailed")}</p>
        ) : all.length === 0 ? (
          <div className="flex flex-col items-start gap-2">
            <p className="text-[0.9375rem] text-text">{t("note.templates.none")}</p>
            <button type="button" onClick={onNewTemplate} className="min-h-11 rounded-[10px] bg-accent px-4 text-sm font-semibold text-on-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
              {t("note.templates.new")}
            </button>
          </div>
        ) : (
          shown.length === 0 && <p className="text-[0.9375rem] text-muted">{t("note.templates.noMatch")}</p>
        )}
        <button type="button" onClick={onClose} className={secondaryButtonClass}>
          {t("common.cancel")}
        </button>
      </div>
    </div>
  );
}

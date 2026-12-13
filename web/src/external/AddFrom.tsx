// SPDX-License-Identifier: AGPL-3.0-or-later
import { X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "../api/error-text";
import { FormError } from "../components/form";
import { useDialog } from "../hooks/useDialog";
import { detect } from "./detect";
import { panes } from "./panes";
import { sourceNames, useOfferedSources, type SourceId } from "./sources";

/** The source last used, on this device: it is chosen the next time. */
const sourceKey = "kumbu.addFrom.source";

// Local storage is a convenience: where it is blocked, the first source is chosen.
function stored(): string | null {
  try {
    return localStorage.getItem(sourceKey);
  } catch {
    return null;
  }
}

function store(source: SourceId) {
  try {
    localStorage.setItem(sourceKey, source);
  } catch {
    // Not remembered; it still holds while the dialog is open.
  }
}

/**
 * Add from… (external notes design §5.1): one dialog, a sheet on a phone, that adds external notes to `folder`
 * (`/Work/People`, or a vault's top). Its sources are a switch where the server offers more than one, the last one used
 * chosen; with one, the dialog is named after it. What is typed or pasted into the field switches to the source it is
 * of (a link, an id or a DOI, as `external` reads them); words search the source chosen.
 */
export default function AddFrom({ folder, onClose }: { folder: string; onClose(): void }) {
  const { t } = useTranslation();
  const id = useId();
  const dialog = useDialog<HTMLDivElement>(onClose);
  const { sources, error } = useOfferedSources();
  const [chosen, setChosen] = useState(stored);
  const [text, setText] = useState("");
  const [focusField, setFocusField] = useState(false);
  const [layer, setLayer] = useState<HTMLDivElement | null>(null);
  const source = sources.find((s) => s === chosen) ?? sources[0] ?? null;
  const Pane = source && panes[source];
  // The pane comes with the account's answer: opened before it, the dialog put the focus on Close, which hands it to
  // the field unless she moved it meanwhile.
  const close = useRef<HTMLButtonElement>(null);
  const ready = source !== null;
  useEffect(() => {
    if (ready && document.activeElement === close.current) layer?.querySelector<HTMLElement>("[data-autofocus]")?.focus();
  }, [ready]); // eslint-disable-line react-hooks/exhaustive-deps

  const choose = (next: SourceId, byText: boolean) => {
    setChosen(next);
    setFocusField(byText);
    store(next);
  };
  const onText = (next: string) => {
    setText(next);
    const of = detect(next, sources);
    if (of && of !== source && sources.includes(of)) choose(of, true);
  };

  return (
    <div ref={setLayer} className="absolute inset-0 z-40 flex items-end justify-center bg-black/55 sm:items-center">
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        className="k-sheet flex max-h-full w-full max-w-lg flex-col gap-4 rounded-t-[16px] border border-line bg-surface p-4 pb-[max(20px,env(safe-area-inset-bottom))] sm:rounded-[16px]"
      >
        <header className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <h2 id={`${id}-title`} className="text-[1.375rem] font-bold break-words text-text">
              {sources.length === 1 ? t("external.addFrom.titleOne", { source: sourceNames[sources[0]] }) : t("external.addFrom.title")}
            </h2>
            <p className="text-sm break-words text-muted">{t("external.addFrom.into", { folder })}</p>
          </div>
          <button ref={close} type="button" aria-label={t("common.close")} onClick={onClose} className="flex size-11 flex-none items-center justify-center rounded-[8px] text-muted hover:bg-surface-2 hover:text-text focus-visible:outline-2 focus-visible:outline-accent">
            <X size={20} aria-hidden />
          </button>
        </header>
        {sources.length > 1 && (
          <div role="radiogroup" aria-label={t("external.addFrom.source")} className="flex flex-none rounded-[9px] border border-line bg-bg p-0.5 sm:max-w-xs">
            {sources.map((s) => (
              <label
                key={s}
                className={`flex min-h-11 flex-1 cursor-pointer items-center justify-center rounded-[7px] text-[0.9375rem] has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent ${
                  s === source ? "bg-accent font-semibold text-on-accent" : "text-text-body"
                }`}
              >
                <input type="radio" name={`${id}-source`} value={s} checked={s === source} onChange={() => choose(s, false)} className="sr-only" />
                {sourceNames[s]}
              </label>
            ))}
          </div>
        )}
        {sources.length === 0 && error !== null && <FormError>{errorText(error)}</FormError>}
        {Pane && <Pane key={source} folder={folder} text={text} onText={onText} onClose={onClose} autoFocus={focusField} layer={layer} />}
      </div>
    </div>
  );
}

// SPDX-License-Identifier: AGPL-3.0-or-later
import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  changedLine, confirmAnswer, confirmQuestion, scopeLine, semanticLine, typeName, UI_TYPES, uiTypeOf, usageLine, withArticle,
  type UiType, type VaultProperty,
} from "./vaultProperties";

/**
 * The type menu under a property's name in the properties box (spec 5.8, T2, T5): the type the vault reads it as,
 * whom that applies to, and a change only after a confirmation that says what fits. A type is vault-wide and never
 * rewrites a note (T3); the change goes through `onChange`. The types are radios, so the arrow keys move between them
 * and a move only proposes: nothing changes before Change type.
 */
export default function PropertyTypeMenu({
  property: p,
  refusal,
  onChange,
  onClose,
  id,
}: {
  property: VaultProperty;
  /** Why this reader may not change types; null when they may. */
  refusal: string | null;
  onChange(type: UiType): Promise<void>;
  onClose(): void;
  id?: string;
}) {
  const { t } = useTranslation();
  const current = uiTypeOf(p);
  const [proposed, setProposed] = useState<UiType | null>(null);
  const [said, setSaid] = useState<{ done: string } | { failed: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const name = useId();
  const progress = semanticLine(p);
  const mayChange = refusal === null;
  const group = useRef<HTMLFieldSetElement>(null);

  const propose = (type: UiType) => {
    setSaid(null);
    setProposed(type === current ? null : type);
  };
  const apply = async () => {
    if (proposed === null) return;
    setBusy(true);
    try {
      await onChange(proposed);
      setSaid({ done: changedLine(p.name, proposed) });
      setProposed(null);
      // The confirmation goes with its buttons: focus stays in the menu, on the type now read.
      group.current?.querySelector<HTMLInputElement>(`input[value="${proposed}"]`)?.focus();
    } catch (e) {
      setSaid({ failed: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  const button = "flex min-h-10 items-center rounded-[6px] px-3.5 text-[0.84375rem] focus-visible:outline-2 focus-visible:outline-accent sm:min-h-8";
  return (
    <div
      id={id}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          onClose();
        }
      }}
      className="my-1 mb-2.5 flex max-w-[32.5rem] flex-col gap-2 rounded-[10px] border border-line bg-surface-2 px-3 py-2.5 font-sans"
    >
      <p className="flex flex-wrap items-baseline gap-2">
        <span className="text-[0.75rem] font-bold tracking-[.06em] text-muted uppercase">{t("queries.typeMenu.type")}</span>
        <span className="text-[0.78125rem] text-muted">{scopeLine(p)}</span>
      </p>
      {current === null && p.guess !== null && (
        <p className="flex flex-wrap items-center gap-2.5 text-[0.84375rem] text-text-body">
          <span>{t("queries.typeMenu.looksLike", { type: withArticle(p.guess) })}</span>
          {mayChange && (
            <button type="button" onClick={() => propose(p.guess!)} className={`${button} bg-accent font-bold text-on-accent`}>
              {t("queries.typeMenu.setAs", { type: typeName(p.guess) })}
            </button>
          )}
        </p>
      )}
      <fieldset ref={group} className="flex flex-wrap gap-1.5">
        <legend className="sr-only">{t("queries.typeMenu.typeOf", { name: p.name })}</legend>
        {/* The fieldset's legend names the group for the reader, the radiogroup role for the tests and tools that ask for it. */}
        <div role="radiogroup" aria-label={t("queries.typeMenu.typeOf", { name: p.name })} className="contents">
          {UI_TYPES.map(({ type }) => {
            const checked = (proposed ?? current) === type;
            return (
              <label
                key={type}
                className={`${button} cursor-pointer border has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent ${
                  current === type ? "border-accent bg-accent text-on-accent" : checked ? "border-accent bg-surface text-text" : "border-line bg-surface text-text-body"
                } ${mayChange ? "" : "cursor-default opacity-70"}`}
              >
                <input type="radio" name={name} value={type} checked={checked} disabled={!mayChange} onChange={() => propose(type)} className="sr-only" />
                {t(`queries.types.label.${type}`)}
              </label>
            );
          })}
        </div>
      </fieldset>
      {refusal !== null && <p className="text-[0.78125rem] text-muted">{refusal}</p>}
      {proposed !== null && (
        <div className="flex flex-col gap-2 rounded-[8px] border border-accent/40 bg-surface px-3 py-2.5">
          <p className="text-[0.875rem] text-text">{confirmQuestion(p, proposed)}</p>
          <p className="text-[0.8125rem] text-text-body">{confirmAnswer(p, proposed)}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy} onClick={() => void apply()} className={`${button} bg-accent font-bold text-on-accent`}>
              {t("queries.overview.changeType")}
            </button>
            <button type="button" onClick={() => setProposed(null)} className={`${button} border border-line text-text`}>
              {t("common.cancel")}
            </button>
          </div>
        </div>
      )}
      {said && "done" in said && (
        <p role="status" className="text-[0.8125rem] text-text-body">
          {said.done}
        </p>
      )}
      {said && "failed" in said && (
        <p role="alert" className="text-[0.8125rem] text-warning">
          {said.failed}
        </p>
      )}
      <p className="flex flex-wrap items-center gap-2.5 border-t border-line pt-2 text-[0.78125rem] text-muted">
        <span>{usageLine(p)}</span>
        {progress && <span>{progress}</span>}
      </p>
    </div>
  );
}

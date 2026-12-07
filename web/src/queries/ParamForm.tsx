// SPDX-License-Identifier: AGPL-3.0-or-later
import type { QueryParam } from "eidolon-core/query/query";
import { X } from "lucide-react";
import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { argOf, defaultTexts, widgetOf } from "./params";

/** How a change came: typing (runs after a pause, the address replaced) or a commit (runs now, a new history entry). */
export type ChangeKind = "typing" | "commit";

export interface ParamFormProps {
  params: readonly QueryParam[];
  /** Each parameter's values as the form shows them. */
  values: Record<string, string[]>;
  /** The message shown under a field: after it was left, not while typing (G7). */
  errors: Record<string, string | null>;
  /** The required parameter the block waits for (G4). */
  highlight: string | null;
  onChange(name: string, values: string[], kind: ChangeKind): void;
  /** A field was left: its message shows, and the address takes a history entry. */
  onLeave(name: string): void;
}

const field = "min-h-10 rounded-[8px] border border-line bg-bg px-2.5 text-text focus-visible:outline-2 focus-visible:outline-accent aria-[invalid=true]:border-warning";

/**
 * A query note's parameters as a form (5.2, G6): one field per parameter, in a row that wraps, its label the name as
 * written, its description and message linked to it. It runs nothing itself: the note's view does, on each change.
 */
export default function ParamForm(props: ParamFormProps) {
  const { t } = useTranslation();
  return (
    <form role="search" aria-label={t("queries.params.form")} onSubmit={(e) => e.preventDefault()} className="my-3 flex flex-wrap items-start gap-x-5 gap-y-3">
      {props.params.map((p) => (
        <Field key={p.name} param={p} {...props} />
      ))}
    </form>
  );
}

function Field({ param, values, errors, highlight, onChange, onLeave }: ParamFormProps & { param: QueryParam }) {
  const { t } = useTranslation();
  const id = useId();
  const widget = widgetOf(param);
  const given = argOf(values, param.name);
  const error = Object.hasOwn(errors, param.name) ? errors[param.name]! : null;
  const described = [param.description !== null && `${id}-desc`, error && `${id}-err`].filter(Boolean).join(" ") || undefined;
  const a11y = { "aria-describedby": described, "aria-invalid": error ? true : undefined, "aria-required": param.required || undefined };
  const change = (v: string[], kind: ChangeKind) => onChange(param.name, v, kind);
  const leave = () => onLeave(param.name);
  const group = widget === "segmented" || widget === "chip-choice" || widget === "switch";
  const fallback = defaultTexts(param);

  let control: ReactNode;
  switch (widget) {
    case "text":
    case "number":
      control = (
        <input
          id={id}
          type={widget === "number" ? "number" : "text"}
          inputMode={widget === "number" ? "decimal" : undefined}
          value={given[0] ?? ""}
          placeholder={fallback?.[0]}
          onChange={(e) => change([e.target.value], "typing")}
          onKeyDown={(e) => e.key === "Enter" && change([e.currentTarget.value], "commit")}
          onBlur={leave}
          className={`${field} ${widget === "number" ? "w-28" : "w-52"}`}
          {...a11y}
        />
      );
      break;
    case "date":
    case "datetime":
      control = (
        <input
          id={id}
          type={widget === "date" ? "date" : "datetime-local"}
          value={given[0] ?? ""}
          onChange={(e) => change([e.target.value], "commit")}
          onBlur={leave}
          className={field}
          {...a11y}
        />
      );
      break;
    case "select":
      control = (
        <select id={id} value={given[0] ?? fallback?.[0] ?? ""} onChange={(e) => change([e.target.value], "commit")} onBlur={leave} className={field} {...a11y}>
          {!param.required && fallback === null && <option value="">{t("queries.params.any")}</option>}
          {param.options.map((o) => (
            <option key={o}>{o}</option>
          ))}
        </select>
      );
      break;
    case "segmented":
      control = <Segmented id={id} param={param} value={given[0] ?? fallback?.[0] ?? ""} onPick={(v) => change(v === "" ? [] : [v], "commit")} a11y={a11y} />;
      break;
    case "switch": {
      const on = (given[0] ?? fallback?.[0]) === "true";
      control = (
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-labelledby={`${id}-label`}
          onClick={() => change([on ? "false" : "true"], "commit")}
          className="relative h-7 w-12 rounded-full border border-line bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent aria-checked:border-accent aria-checked:bg-accent/30"
          {...a11y}
        >
          <span aria-hidden className={`absolute top-0.5 size-5 rounded-full transition-[left] ${on ? "left-6 bg-accent" : "left-0.5 bg-muted"}`} />
        </button>
      );
      break;
    }
    case "chips":
      control = <ChipInput id={id} values={given} onChange={(v) => change(v, "commit")} onLeave={leave} a11y={a11y} />;
      break;
    case "chip-choice":
      control = (
        <div role="group" aria-labelledby={`${id}-label`} className="flex flex-wrap gap-1.5" {...a11y}>
          {param.options.map((o) => {
            const on = given.includes(o);
            return (
              <button
                key={o}
                type="button"
                aria-pressed={on}
                onClick={() => change(on ? given.filter((g) => g !== o) : [...given, o], "commit")}
                className={`min-h-9 rounded-full border px-3 text-[0.8125rem] focus-visible:outline-2 focus-visible:outline-accent ${on ? "border-accent bg-accent/15 text-accent-text" : "border-line text-text-body"}`}
              >
                {o}
              </button>
            );
          })}
        </div>
      );
      break;
  }

  return (
    <div className={`flex flex-col gap-1 rounded-[10px] ${highlight === param.name ? "-m-1.5 p-1.5 ring-2 ring-accent" : ""}`}>
      {group ? (
        <span id={`${id}-label`} className="flex items-baseline gap-2 font-mono text-[0.8125rem] text-text">
          {param.name}
          {param.required && <span className="font-sans text-[0.75rem] text-muted">{t("queries.params.required")}</span>}
        </span>
      ) : (
        <label id={`${id}-label`} htmlFor={id} className="flex items-baseline gap-2 font-mono text-[0.8125rem] text-text">
          {param.name}
          {param.required && <span className="font-sans text-[0.75rem] text-muted">{t("queries.params.required")}</span>}
        </label>
      )}
      {control}
      {param.description !== null && (
        <span id={`${id}-desc`} className="max-w-64 text-[0.75rem] text-muted">
          {param.description}
        </span>
      )}
      {error && (
        <span id={`${id}-err`} className="max-w-64 text-[0.75rem] text-warning">
          {error}
        </span>
      )}
    </div>
  );
}

/** A few short options as one row of choices, a radio group the arrows move through (G6). */
function Segmented({ id, param, value, onPick, a11y }: { id: string; param: QueryParam; value: string; onPick(v: string): void; a11y: object }) {
  const { t } = useTranslation();
  const choices = [...(!param.required && param.default === null ? [{ v: "", label: t("queries.params.any") }] : []), ...param.options.map((o) => ({ v: o, label: o }))];
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const current = Math.max(0, choices.findIndex((c) => c.v === value));
  const onKey = (e: KeyboardEvent, i: number) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const to = (i + step + choices.length) % choices.length;
    refs.current[to]?.focus();
    onPick(choices[to].v);
  };
  return (
    <div role="radiogroup" aria-labelledby={`${id}-label`} className="inline-flex rounded-[8px] border border-line bg-bg p-0.5" {...a11y}>
      {choices.map((c, i) => (
        <button
          key={c.v}
          ref={(el) => {
            refs.current[i] = el;
          }}
          type="button"
          role="radio"
          aria-checked={i === current}
          tabIndex={i === current ? 0 : -1}
          onClick={() => onPick(c.v)}
          onKeyDown={(e) => onKey(e, i)}
          className={`min-h-9 rounded-[6px] px-3 text-[0.8125rem] focus-visible:outline-2 focus-visible:outline-accent ${i === current ? "bg-surface-2 font-medium text-text" : "text-muted"}`}
        >
          {c.label}
        </button>
      ))}
    </div>
  );
}

/** Values typed one by one (G6): Enter adds the text, Backspace in an empty field takes the last one off. */
function ChipInput({ id, values, onChange, onLeave, a11y }: { id: string; values: string[]; onChange(v: string[]): void; onLeave(): void; a11y: object }) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  return (
    <div data-chip-input className={`${field} flex w-64 flex-wrap items-center gap-1 py-1`}>
      {values.map((v, i) => (
        <span key={`${v}-${i}`} className="inline-flex items-center gap-0.5 rounded-[4px] bg-surface-2 py-0.5 pr-0.5 pl-1.5 text-[0.75rem] text-text-body">
          {v}
          <button type="button" aria-label={t("queries.params.remove", { value: v })} onClick={() => onChange(values.filter((_, j) => j !== i))} className="inline-flex size-5 items-center justify-center rounded-[4px] text-muted focus-visible:outline-2 focus-visible:outline-accent">
            <X size={12} aria-hidden />
          </button>
        </span>
      ))}
      <input
        id={id}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && text.trim() !== "") {
            onChange([...values, text.trim()]);
            setText("");
          } else if (e.key === "Backspace" && text === "" && values.length > 0) onChange(values.slice(0, -1));
        }}
        onBlur={onLeave}
        className="min-w-16 flex-1 bg-transparent outline-none"
        {...a11y}
      />
    </div>
  );
}

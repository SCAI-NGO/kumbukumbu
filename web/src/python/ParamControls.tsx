// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { formatLocale } from "../i18n/i18n";
import type { Param, Value } from "./params";

/** How long a field waits after the last key before its value counts. */
export const FIELD_MS = 1000;

const fieldClass = "h-8 rounded-[6px] border border-line bg-surface-2 px-2 text-sm text-text focus-visible:outline-2 focus-visible:outline-accent";

/**
 * A python block's parameters as controls in its bar (ADR 0141): a dropdown, a slider, a switch, a text or number
 * field, as Colab's forms say. `onCommit` takes a value once it counts: a slider released, a dropdown or switch
 * changed, a field a second after its last key (or on Enter, or leaving it). `notSaved`: the reader may only read the
 * note, so a value runs in their browser and is not written. Print shows each value as text.
 *
 * Nothing here knows Python: a control is the plain model of `params.ts`, which the Colab parser maps into, so other
 * forms of parameters can use the same controls.
 */
export function ParamControls({ params, values, notSaved, onCommit }: { params: Param[]; values: Record<string, Value>; notSaved: boolean; onCommit(param: Param, value: Value): void }) {
  const { t } = useTranslation();
  const valueOf = (p: Param) => values[p.name] ?? p.value;
  return (
    <div role="group" aria-label={t("python.params.label")} className="border-b border-line px-2 py-1.5 text-sm">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 print:hidden">
        {params.map((p) => (
          <Control key={`${p.line}:${p.name}`} param={p} value={valueOf(p)} onCommit={(v) => onCommit(p, v)} />
        ))}
        {notSaved && (
          <span title={t("python.params.notSavedHint")} className="rounded-[4px] bg-surface-2 px-1.5 font-mono text-[0.75rem] text-muted">
            {t("python.params.notSaved")}
          </span>
        )}
      </div>
      <p className="hidden font-mono text-[0.8125rem] text-text-body print:block">{params.map((p) => `${p.name}: ${String(valueOf(p))}`).join(" · ")}</p>
    </div>
  );
}

function Control({ param, value, onCommit }: { param: Param; value: Value; onCommit(value: Value): void }) {
  const { control, name } = param;
  const label = <span className="font-mono text-[0.8125rem] text-text-body">{name}</span>;
  if (control.kind === "boolean")
    return (
      <label className="flex min-h-8 items-center gap-2">
        <input type="checkbox" role="switch" checked={value === true} onChange={(e) => onCommit(e.target.checked)} className="accent-accent" />
        {label}
      </label>
    );
  if (control.kind === "dropdown")
    return (
      <label className="flex items-center gap-2">
        {label}
        <select
          value={String(control.options.indexOf(value as string | number))}
          onChange={(e) => onCommit(control.options[Number(e.target.value)]!)}
          className={fieldClass}
        >
          {control.options.map((o, i) => (
            <option key={i} value={String(i)}>
              {String(o)}
            </option>
          ))}
        </select>
      </label>
    );
  if (control.kind === "slider") return <Slider label={label} name={name} min={control.min} max={control.max} step={control.step} value={Number(value)} onCommit={onCommit} />;
  return <Field label={label} kind={control.kind} integer={control.kind === "number" && control.integer === true} value={value} onCommit={onCommit} />;
}

function Slider({ label, name, min, max, step, value, onCommit }: { label: ReactNode; name: string; min: number; max: number; step: number; value: number; onCommit(value: number): void }) {
  // The value moves with the thumb; it counts once the slider is let go.
  const [moving, setMoving] = useState<number | null>(null);
  const shown = moving ?? value;
  const commit = () => {
    if (moving !== null && moving !== value) onCommit(moving);
    setMoving(null);
  };
  return (
    <label className="flex items-center gap-2">
      {label}
      <input
        type="range"
        aria-label={name}
        min={min}
        max={max}
        step={step}
        value={shown}
        onChange={(e) => setMoving(Number(e.target.value))}
        onPointerUp={commit}
        onKeyUp={commit}
        onBlur={commit}
        className="w-36 accent-accent"
      />
      <span className="min-w-[3ch] font-mono text-[0.8125rem] text-text tabular-nums">{shown.toLocaleString(formatLocale(), { maximumFractionDigits: 6 })}</span>
    </label>
  );
}

function Field({ label, kind, integer, value, onCommit }: { label: ReactNode; kind: "string" | "number"; integer: boolean; value: Value; onCommit(value: Value): void }) {
  const [text, setText] = useState(String(value));
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // The value from the code (written, or changed elsewhere) shows unless the field is being typed in.
  useEffect(() => {
    if (timer.current === undefined) setText(String(value));
  }, [value]);
  useEffect(() => () => clearTimeout(timer.current), []);
  const parsed = (raw: string): Value | null => {
    if (kind === "string") return raw;
    const n = raw.trim() === "" ? NaN : Number(raw);
    return Number.isFinite(n) && (!integer || Number.isInteger(n)) ? n : null;
  };
  const commit = (raw: string) => {
    clearTimeout(timer.current);
    timer.current = undefined;
    const v = parsed(raw);
    if (v !== null && v !== value) onCommit(v);
  };
  const invalid = parsed(text) === null;
  return (
    <label className="flex items-center gap-2">
      {label}
      <input
        type="text"
        inputMode={kind === "number" ? (integer ? "numeric" : "decimal") : undefined}
        aria-invalid={invalid || undefined}
        value={text}
        onChange={(e) => {
          const raw = e.target.value;
          setText(raw);
          clearTimeout(timer.current);
          timer.current = setTimeout(() => commit(raw), FIELD_MS);
        }}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          // Enter takes the value, and stays out of the block's own Enter shortcuts.
          e.preventDefault();
          e.stopPropagation();
          commit(text);
        }}
        onBlur={() => timer.current !== undefined && commit(text)}
        className={`${fieldClass} ${kind === "number" ? "w-24" : "w-44"} ${invalid ? "border-warning" : ""}`}
      />
    </label>
  );
}

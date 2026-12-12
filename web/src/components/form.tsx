// SPDX-License-Identifier: AGPL-3.0-or-later
import { useId, type ReactNode } from "react";

/** The frame of the screens before the app: sign-in, join, forgot password, and the start screen (without a title). */
export function AuthScreen({ title, lead, children }: { title?: string; lead?: ReactNode; children?: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center gap-6 px-4 py-10">
      <header>
        <p className="font-mono text-[0.6875rem] uppercase tracking-[0.08em] text-accent-text">Kumbu²</p>
        {title && <h1 className="mt-2 text-[1.75rem] leading-tight font-bold break-words text-text">{title}</h1>}
        {lead && <p className="mt-2 text-text-body">{lead}</p>}
      </header>
      {children}
    </main>
  );
}

export const labelClass = "font-mono text-[0.6875rem] uppercase tracking-[0.08em] text-muted";
// 16 px text so iOS doesn't zoom in; 48 px high for the thumb.
export const inputClass =
  "h-12 w-full rounded-[10px] border border-line bg-surface px-3 text-base text-text placeholder:text-dim focus:border-accent focus:outline-none";
/** A field for a few digits ("Show early: 7 days before"): the inputs' look without their full width. */
export const narrowInputClass = `${inputClass.replace("w-full", "w-24")} flex-none`;
export const primaryButtonClass =
  "min-h-12 w-full rounded-[12px] bg-accent px-4 font-medium text-on-accent disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
export const secondaryButtonClass =
  "min-h-11 rounded-[10px] border border-line bg-surface-2 px-4 text-text disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-accent";
/** What can't be undone (UX package spec §0.2, §0.6): solid red, and neutral grey while it can't be pressed, never a dimmed red. */
export const dangerButtonClass =
  "min-h-12 rounded-[12px] bg-danger-solid px-4 font-medium text-on-danger disabled:bg-raised disabled:text-dim focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

/** A red ghost: outlined in the danger colour, for a step that a dialog still asks about. */
export const dangerGhostButtonClass =
  "min-h-11 flex-none rounded-[10px] border border-danger px-4 text-[0.9375rem] font-medium text-danger hover:bg-danger/10 focus-visible:outline-2 focus-visible:outline-accent";

export function TextField(props: {
  label: string;
  value: string;
  onChange(value: string): void;
  autoComplete: string;
  mono?: boolean;
  /** For a field that isn't a username and sits before a password: the managers then leave it alone. */
  ignoreManagers?: boolean;
  type?: "text" | "email";
  maxLength?: number;
  /** For a person's name, which starts with capitals; everything else is typed as it is. */
  words?: boolean;
  /** For a dialog's first field when something else comes before it: the dialog focuses the one marked. */
  first?: boolean;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className={labelClass}>
        {props.label}
      </label>
      <input
        id={id}
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
        type={props.type ?? "text"}
        maxLength={props.maxLength}
        autoComplete={props.autoComplete}
        autoCapitalize={props.words ? "words" : "none"}
        autoCorrect="off"
        spellCheck={false}
        required
        data-autofocus={props.first ? true : undefined}
        {...(props.ignoreManagers && { "data-bwignore": "true", "data-1p-ignore": "true", "data-lpignore": "true" })}
        className={`${inputClass}${props.mono ? " font-mono" : ""}`}
      />
    </div>
  );
}

export function FormError({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="rounded-[10px] border border-line bg-surface-2 px-3 py-2 text-text">
      {children}
    </p>
  );
}

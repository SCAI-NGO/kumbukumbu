// SPDX-License-Identifier: AGPL-3.0-or-later
import { useId, type ReactNode } from "react";

/** A settings page's frame; `aside` sits in the title's line: a "Preview" badge beside it, a "Saved" tick pushed right. */
export function Section({ title, id: anchor, aside, children }: { title: string; id?: string; aside?: ReactNode; children: ReactNode }) {
  const id = useId();
  const heading = (
    <h2 id={id} className="text-lg font-bold text-text">
      {title}
    </h2>
  );
  return (
    <section id={anchor} aria-labelledby={id} className="flex flex-col gap-4 rounded-[14px] border border-line bg-surface p-4">
      {aside ? (
        <div className="flex flex-wrap items-center gap-2">
          {heading}
          {aside}
        </div>
      ) : (
        heading
      )}
      {children}
    </section>
  );
}

export function Done({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="text-text">
      {children}
    </p>
  );
}

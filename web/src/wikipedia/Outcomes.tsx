// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ReactNode, Ref } from "react";
import { HttpError } from "../api/client";
import { errorText } from "../api/error-text";

/** A path inside its vault, as she reads it: `/Wiki/People/Schiller.md` is "People/Schiller"; the vault's top is its name. */
export const shown = (path: string) => path.split("/").slice(2).join("/").replace(/\.md$/, "") || path.split("/")[1];

/** Wikipedia away or failing (502) says so in the server's own sentence; everything else as the app says it. */
export const sentence = (error: unknown) => (error instanceof HttpError && error.status === 502 && error.message ? error.message : errorText(error));

/** What became of each article of an add or an update, a line each: its name, then what happened to it. The caller
 * holds it in a live region, so a screen reader hears the lines as they come, and focuses it once they are in. */
export default function Outcomes({ label, items, ref }: { label: string; items: { key: string; title: string; text: ReactNode }[]; ref?: Ref<HTMLUListElement> }) {
  return (
    <ul ref={ref} tabIndex={-1} aria-label={label} className="flex flex-col gap-1 border-t border-line pt-3 focus:outline-none">
      {items.map(({ key, title, text }) => (
        <li key={key} className="text-text-body">
          <span className="font-medium text-text">{title}</span>
          {": "}
          {text}
        </li>
      ))}
    </ul>
  );
}

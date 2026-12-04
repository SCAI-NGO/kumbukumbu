// SPDX-License-Identifier: AGPL-3.0-or-later
import { useId, useState } from "react";
import { setAutoRefresh, storedAutoRefresh } from "../../note/autoRefresh";
import { Section } from "./Section";

/** Settings › Editor (UX package spec §11.1): changes made elsewhere for now; the editor's own settings follow with 1.0.0. */
export default function Editor() {
  return <ElsewhereSection />;
}

/** Kept in this browser only, like the theme: Write mode is never refreshed by itself, whatever is chosen here. */
function ElsewhereSection() {
  const id = useId();
  const [on, setOn] = useState(storedAutoRefresh);
  return (
    <Section title="Changes made elsewhere">
      <label className="flex min-h-11 cursor-pointer items-start gap-3 text-text">
        <input
          type="checkbox"
          checked={on}
          aria-describedby={`${id}-what`}
          onChange={(e) => {
            setOn(e.target.checked);
            setAutoRefresh(e.target.checked);
          }}
          className="mt-0.5 size-5 shrink-0 accent-accent"
        />
        Refresh Read mode automatically
      </label>
      <p id={`${id}-what`} className="text-sm text-text-body">
        When the note you are reading is changed by an agent, another tab or another device, it is shown at once, with what changed tinted. Off, a bar
        says so and you refresh when you are ready. Write mode never replaces your text by itself. Kept on this device only.
      </p>
    </Section>
  );
}

// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from "react-i18next";
import { NEEDS_CONNECTION, useOffline } from "../offline/mode";
import type { SearchMode } from "../state/editor";

/** The modes in their order; each is named and explained by `search.modes.<mode>.label` and `.hint`. */
export const MODES: readonly SearchMode[] = ["hybrid", "meaning", "exact", "text"];

export default function ModeChips({ mode, onChange }: { mode: SearchMode; onChange(mode: SearchMode): void }) {
  // Meaning and Text are the server's: offline their chips stay, dimmed, and the chosen mode is kept for when it's back (§3a).
  const offline = useOffline();
  const { t } = useTranslation();
  return (
    <div role="group" aria-label={t("search.modes.label")} className="flex gap-2">
      {MODES.map((m) => (
        <button
          key={m}
          type="button"
          aria-pressed={mode === m}
          disabled={offline && m !== "exact"}
          title={offline && m !== "exact" ? NEEDS_CONNECTION : undefined}
          onClick={() => onChange(m)}
          className={`min-h-11 flex-1 rounded-full border px-3 text-[0.875rem] focus-visible:outline-2 focus-visible:outline-accent ${
            mode === m ? "border-accent bg-accent text-on-accent" : "border-line bg-surface text-text-body"
          } disabled:opacity-40`}
        >
          {t(`search.modes.${m}.label`)}
        </button>
      ))}
    </div>
  );
}
